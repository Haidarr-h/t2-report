import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCsv, parseTable, toCsv } from './csv';
import { parseAnnouncements, parseHandoverText, parseNote } from './importParser';
import { importItems, submitHandover, updateItem, createItem, addNote } from './ops';
import { emptyDB } from './storage';
import { buildHandoverText } from './handoverText';
import { isStale } from './selectors';
import { isoWeek, periodKey, shiftAt, wibIso } from './shift';
import { TABLES } from './types';

// Sanitized sample in the team's real HO format (no real names / links).
const SAMPLE = `HO Shift 3 ke Shift 1 :

Reminder/Standstill/Pending :

1. [Confirmation] Configuration for OTEL_METRICS_EXPORTER
> Kalau ada deployment jangan lupa infoin

2. [Axisnet][P2] INCM-20261127-00013140 - SR drop pkg-x: 2072 5xx
> berada di sisi WCT team

HO :

1. [Action Required] High Memory on svc-a (ns-a) | INCM-20261016-00105251Incident Ticket
> Config di UAT sudah diubah
> 24 Nov, Pertanyaan stress test sudah dijawab
> 8/12: sudah fu
> 8/12: sudah fu

2. RCA - SR Drop svc-b — Root Cause Update
> 07 Des | Sudah FU Email

3. [Finding] High CPU on host-1 | INCM-20261206-00039392
> Email baru

TKPI, SKPI & TPS :
> TKPI done justif

🚨Aware akan ada project NARU
`;

const WIB_8_DEC_10AM = Date.parse('2026-12-08T10:00:00+07:00');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(WIB_8_DEC_10AM);
  vi.stubGlobal('crypto', { randomUUID: () => Math.random().toString(16).slice(2) + Date.now().toString(16) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('shift', () => {
  it('maps WIB hours to shifts, S3 after midnight belongs to the previous date', () => {
    const at = (s: string) => shiftAt(Date.parse(s));
    expect(at('2026-12-08T06:59:00+07:00')).toMatchObject({ no: 3, date: '2026-12-07' });
    expect(at('2026-12-08T07:00:00+07:00')).toMatchObject({ no: 1, date: '2026-12-08' });
    expect(at('2026-12-08T15:00:00+07:00')).toMatchObject({ no: 2, date: '2026-12-08' });
    expect(at('2026-12-08T23:30:00+07:00')).toMatchObject({ no: 3, date: '2026-12-08' });
  });

  it('formats WIB ISO and period keys', () => {
    expect(wibIso(Date.parse('2026-12-08T00:15:00Z'))).toBe('2026-12-08T07:15:00+07:00');
    expect(isoWeek('2026-12-08')).toBe('2026-W50');
    const s = shiftAt();
    expect(periodKey('shift', s)).toBe('2026-12-08-S1');
    expect(periodKey('daily', s)).toBe('2026-12-08');
  });
});

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const rows = [{ a: 'x, "y"', b: 'line1\nline2' }, { a: '', b: 'plain' }];
    const text = toCsv(['a', 'b'], rows);
    expect(parseTable(text, ['a', 'b'])).toEqual(rows);
    expect(parseCsv('﻿a,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('fills missing columns with empty strings', () => {
    expect(parseTable('id\n1\n', ['id', 'name'])).toEqual([{ id: '1', name: '' }]);
  });
});

describe('import parser', () => {
  it('parses sections, tags, tickets and dated notes', () => {
    const items = parseHandoverText(SAMPLE);
    expect(items).toHaveLength(5);

    const [otel, sr, mem, rca, cpu] = items;
    expect(otel).toMatchObject({ bucket: 'standstill', tag: 'Confirmation', ticket_id: '' });
    expect(sr).toMatchObject({ tag: 'Axisnet', ticket_id: 'INCM-20261127-00013140', status: 'waiting_other_team' });
    expect(sr.title).toBe('[P2] SR drop pkg-x: 2072 5xx');

    expect(mem).toMatchObject({ bucket: 'active', ticket_id: 'INCM-20261016-00105251', title: 'High Memory on svc-a (ns-a)' });
    expect(mem.notes).toEqual([
      { date: null, body: 'Config di UAT sudah diubah' },
      { date: '2026-11-24', body: 'Pertanyaan stress test sudah dijawab' },
      { date: '2026-12-08', body: 'sudah fu' }, // duplicate dropped
    ]);
    expect(mem.status).toBe('waiting_app_owner');

    expect(rca).toMatchObject({ tag: '', title: 'RCA - SR Drop svc-b — Root Cause Update' });
    expect(rca.notes[0]).toEqual({ date: '2026-12-07', body: 'Sudah FU Email' });
    expect(cpu.status).toBe('need_action');
  });

  it('reads 🚨 lines as announcements, without duplicates', () => {
    expect(parseAnnouncements(SAMPLE + '\n🚨 Aware akan ada project NARU')).toEqual(['Aware akan ada project NARU']);
  });

  it('never dates a note in the future', () => {
    expect(parseNote('30/12: x').date).toBe('2025-12-30');
    expect(parseNote('5 Des: x').date).toBe('2026-12-05');
    expect(parseNote('Update 20 Nov').date).toBeNull();
  });

  it('imports once, then only appends new notes on re-import', () => {
    const db = emptyDB();
    const first = importItems(db, parseHandoverText(SAMPLE), 'tester');
    expect(first).toMatchObject({ created: 5, updated: 0 });
    const again = importItems(db, parseHandoverText(SAMPLE + '\n'), 'tester');
    expect(again).toMatchObject({ created: 0, updated: 5, notes: 0 });
    expect(db.items).toHaveLength(5);

    // Last activity comes from the newest dated note; old-only items become stale.
    const rca = db.items.find((i) => i.title.startsWith('RCA'))!;
    expect(rca.last_activity_at).toBe('2026-12-07T00:00:00+07:00');
    expect(isStale(rca)).toBe(false);
    vi.setSystemTime(Date.parse('2026-12-09T10:00:00+07:00'));
    expect(isStale(rca)).toBe(true);
  });
});

describe('ops + handover', () => {
  it('logs field changes as system notes and handles close at handover', () => {
    const db = emptyDB();
    const id = createItem(db, { title: 'Disk 90% on host-x', ticket_id: 'INCM-20261208-00000001' }, 'A');
    addNote(db, id, { author: 'A', body: 'Sudah FU email', kind: 'fu' });
    updateItem(db, id, { status: 'waiting_app_owner', waiting_on: 'app owner' }, 'A');
    const sys = db.notes.filter((n) => n.kind === 'system').map((n) => n.body);
    expect(sys.at(-1)).toBe('Status: Need Action (us) → Waiting App Owner; Waiting on: — → app owner');
    expect(db.notes.every((n) => n.shift === 'S1')).toBe(true);

    const shift = shiftAt();
    const text = buildHandoverText(db, { author: 'A', shift, decisions: { [id]: 'close' }, generalNote: 'cek NARU' });
    expect(text).toContain('HO Shift 1 ke Shift 2 — 08/12/2026');
    expect(text).toContain('✅ Closed di shift ini :\n1. Disk 90% on host-x | INCM-20261208-00000001');
    expect(text).toContain('Catatan :\ncek NARU');

    submitHandover(db, { author: 'A', shift, decisions: { [id]: 'close' }, generalNote: '', text });
    expect(db.items[0].status).toBe('closed');
    expect(db.items[0].closed_at).not.toBe('');
    expect(db.handovers).toHaveLength(1);
  });

  it('renders action items first with status, stale warning and last notes', () => {
    const db = emptyDB();
    const id = createItem(db, { title: 'OOMKilled svc-z', tag: 'Alert', ticket_id: 'INCM-20261201-00000002', waiting_on: 'app owner' }, 'B');
    addNote(db, id, { author: 'B', body: 'Sudah FU email', kind: 'fu' });
    vi.setSystemTime(Date.parse('2026-12-11T08:00:00+07:00'));
    const text = buildHandoverText(db, { author: 'C', shift: shiftAt(), decisions: { [id]: 'action' }, generalNote: '' });
    expect(text).toContain('🔴 Perlu action shift berikutnya :\n1. [Alert] OOMKilled svc-z | INCM-20261201-00000002');
    expect(text).toContain('> Status: Need Action (us) (app owner)');
    expect(text).toContain('> ⚠️ Belum ada FU >48 jam (last 08/12 10:00)');
    expect(text).toContain('> 08/12 10:00 S1 B: Sudah FU email');
  });

  it('every table has id as first column', () => {
    for (const t of Object.values(TABLES)) expect(t.cols[0]).toBe('id');
  });
});
