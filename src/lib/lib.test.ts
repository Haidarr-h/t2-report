import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCsv, parseTable, toCsv } from './csv';
import { ackAll, ackItem, addNote, deleteDeploy, rescheduleDeploy, saveDeploy, setDeployOutcome, closeItem, createItem, deleteNote, editItem, editNote, findOpenByTicket, importRows, reopenItem, resumeItem, setExtra, setPending } from './ops';
import { hoText, xlsxSheets } from './export';
import { diffRows } from './store';
import { followUp, isDeployClosed, isStale, lastUpdate, needsAck, notesOf } from './selectors';
import { ackWindowStart, shiftAt, wibIso } from './shift';
import { emptyDB, mutateDB, type Backend } from './storage';
import { TABLES } from './types';

const WIB_8_DEC_10AM = Date.parse('2026-12-08T10:00:00+07:00');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(WIB_8_DEC_10AM);
});
afterEach(() => vi.useRealTimers());

describe('shift', () => {
  it('maps WIB hours to shifts; S3 after midnight belongs to the previous date', () => {
    const at = (s: string) => shiftAt(Date.parse(s));
    expect(at('2026-12-08T06:59:00+07:00')).toMatchObject({ no: 3, date: '2026-12-07' });
    expect(at('2026-12-08T07:00:00+07:00')).toMatchObject({ no: 1, date: '2026-12-08' });
    expect(at('2026-12-08T15:00:00+07:00')).toMatchObject({ no: 2, date: '2026-12-08' });
    expect(at('2026-12-08T23:30:00+07:00')).toMatchObject({ no: 3, date: '2026-12-08' });
    expect(wibIso(Date.parse('2026-12-08T00:15:00Z'))).toBe('2026-12-08T07:15:00+07:00');
  });
});

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const rows = [{ a: 'x, "y"', b: 'line1\nline2' }, { a: '', b: 'plain' }];
    expect(parseTable(toCsv(['a', 'b'], rows), ['a', 'b'])).toEqual(rows);
    expect(parseCsv('﻿a,b\r\n1,2\r\n')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('fills missing columns with empty strings', () => {
    expect(parseTable('id\n1\n', ['id', 'name'])).toEqual([{ id: '1', name: '' }]);
  });
});

describe('issue flow', () => {
  it('create → update → close → reopen, each stamped with author, shift and time', () => {
    const db = emptyDB();
    const id = createItem(db, {
      subject: ' [Alert] Disk 90% on host-x | INCM-20261208-00000001 ',
      ticket_id: 'INCM-20261208-00000001',
      raised_by: 'Haidar',
    });
    const item = db.items[0];
    expect(item).toMatchObject({ subject: '[Alert] Disk 90% on host-x | INCM-20261208-00000001', raised_by: 'Haidar', status: 'open' });
    expect(findOpenByTicket(db, 'INCM-20261208-00000001')?.id).toBe(id);

    vi.setSystemTime(Date.parse('2026-12-08T16:30:00+07:00'));
    addNote(db, id, { author: 'Raihan', body: 'Sudah FU email ke app owner' });
    expect(lastUpdate(db, id)).toMatchObject({ author: 'Raihan', shift: 'S2', created_at: '2026-12-08T16:30:00+07:00' });
    expect(item.last_activity_at).toBe('2026-12-08T16:30:00+07:00');

    editItem(db, id, { subject: 'Disk 90% on host-x', ticket_id: 'INCM-20261208-00000001', raised_by: 'Haidar' }, 'Raihan');
    expect(item.subject).toBe('Disk 90% on host-x');

    closeItem(db, id, 'Raihan');
    expect(item).toMatchObject({ status: 'closed', closed_by: 'Raihan', closed_at: '2026-12-08T16:30:00+07:00' });
    expect(findOpenByTicket(db, 'INCM-20261208-00000001')).toBeUndefined();

    reopenItem(db, id, 'Haidar');
    expect(item).toMatchObject({ status: 'open', closed_by: '', closed_at: '' });

    expect(notesOf(db, id).map((n) => n.body)).toEqual([
      'Issue created',
      'Sudah FU email ke app owner',
      'Subject: [Alert] Disk 90% on host-x | INCM-20261208-00000001 → Disk 90% on host-x',
      'Issue closed',
      'Issue reopened',
    ]);
  });

  it('edits a timeline entry without changing its time/author or the follow-up clock', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    addNote(db, id, { author: 'A', body: 'sudah fu emial' });
    const note = db.notes.at(-1)!;
    const before = { created_at: note.created_at, author: note.author, last: db.items[0].last_activity_at };

    vi.setSystemTime(Date.parse('2026-12-11T09:00:00+07:00'));
    editNote(db, note.id, { body: 'sudah FU email' }, 'B');
    expect(note).toMatchObject({ body: 'sudah FU email', created_at: before.created_at, author: 'A', edited_by: 'B', edited_at: '2026-12-11T09:00:00+07:00' });
    expect(db.items[0].last_activity_at).toBe(before.last);
    expect(isStale(db.items[0])).toBe(true);

    const sys = db.notes.find((n) => n.kind === 'system')!;
    editNote(db, sys.id, { body: 'hacked' }, 'B');
    expect(sys.body).toBe('Issue created');
  });

  it('changes the author of an entry and the raised-by of an issue', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'Haidar' });
    addNote(db, id, { author: 'Haidr', body: 'sudah FU' });
    const note = db.notes.at(-1)!;
    editNote(db, note.id, { body: 'sudah FU', author: 'Haidar' }, 'Haidar');
    expect(note).toMatchObject({ author: 'Haidar', edited_by: 'Haidar' });

    editItem(db, id, { subject: 'x', ticket_id: '', raised_by: 'Raihan' }, 'Haidar');
    expect(db.items[0].raised_by).toBe('Raihan');
    expect(db.notes.at(-1)!.body).toBe('Raised by: Haidar → Raihan');
  });

  it('deletes an entry and rolls the follow-up clock back', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    vi.setSystemTime(Date.parse('2026-12-09T10:00:00+07:00'));
    addNote(db, id, { author: 'A', body: 'real FU' });
    vi.setSystemTime(Date.parse('2026-12-11T12:00:00+07:00'));
    addNote(db, id, { author: 'A', body: 'oops, wrong issue' });
    expect(isStale(db.items[0])).toBe(false);

    deleteNote(db, db.notes.at(-1)!.id);
    expect(db.notes.map((n) => n.body)).toEqual(['Issue created', 'real FU']);
    expect(db.items[0].last_activity_at).toBe('2026-12-09T10:00:00+07:00');
    expect(isStale(db.items[0])).toBe(true);

    deleteNote(db, db.notes[0].id); // automatic entry: refused
    expect(db.notes).toHaveLength(2);
  });

  it('flags open issues with no update for more than 48h', () => {
    const db = emptyDB();
    createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    expect(isStale(db.items[0])).toBe(false);
    vi.setSystemTime(Date.parse('2026-12-10T10:01:00+07:00'));
    expect(isStale(db.items[0])).toBe(true);
    closeItem(db, db.items[0].id, 'A');
    expect(isStale(db.items[0])).toBe(false);
  });
});

describe('storage', () => {
  it('re-reads before writing, so a concurrent change is not overwritten', async () => {
    const files = new Map<string, string>();
    const b: Backend = { kind: 'browser', name: 'mem', read: async (f) => files.get(f) ?? null, write: async (f, t) => void files.set(f, t) };

    await mutateDB(b, (db) => void createItem(db, { subject: 'first', ticket_id: '', raised_by: 'A' }));
    // Someone else adds an issue directly in the files…
    await mutateDB(b, (db) => void createItem(db, { subject: 'second', ticket_id: '', raised_by: 'B' }));
    // …and our next change still sees both.
    const db = await mutateDB(b, (d) => addNote(d, d.items[0].id, { author: 'A', body: 'update' }));
    expect(db.items.map((i) => i.subject)).toEqual(['first', 'second']);
    expect(files.get(TABLES.items.file)!.split('\n')[0]).toBe(TABLES.items.cols.join(','));
  });
});

describe('sheet sync', () => {
  it('diffs rows by id: only changed rows are updated, new ones appended, removed ones deleted', () => {
    const cols = ['id', 'body'];
    const before = [
      { id: 'a', body: 'same' },
      { id: 'b', body: 'old' },
      { id: 'c', body: 'gone' },
    ];
    const after = [
      { id: 'a', body: 'same' },
      { id: 'b', body: 'new' },
      { id: 'd', body: 'added' },
    ];
    expect(diffRows(before, after, cols)).toEqual({
      updates: [{ id: 'b', body: 'new' }],
      appends: [{ id: 'd', body: 'added' }],
      deletes: ['c'],
    });
  });

  it('imports CSV rows once; re-running skips existing ids', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    const items = [{ ...db.items[0] }, { ...db.items[0], id: 'other', subject: 'y' }];
    const notes = [{ ...db.notes[0] }, { ...db.notes[0], id: 'n2', item_id: 'other' }];
    expect(importRows(db, items, notes)).toEqual({ items: 1, notes: 1 });
    expect(importRows(db, items, notes)).toEqual({ items: 0, notes: 0 });
    expect(db.items.map((i) => i.id)).toEqual([id, 'other']);
  });
});

const at = (iso: string) => vi.setSystemTime(Date.parse(iso));

describe('pending', () => {
  const make = () => {
    const db = emptyDB();
    const id = createItem(db, { subject: '[Error] Batch job failed', ticket_id: 'INCM-20261208-00000002', raised_by: 'Haidar' });
    return { db, id, item: db.items[0] };
  };

  it('open → pending (reason + remind date) → open, logged on the timeline', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: '  Waiting fix or deployment ', remind_at: '2026-12-10' }, 'Raihan');
    expect(item).toMatchObject({ status: 'pending', pending_reason: 'Waiting fix or deployment', remind_at: '2026-12-10' });
    expect(notesOf(db, id).at(-1)).toMatchObject({ kind: 'system', body: 'Set to pending: Waiting fix or deployment · remind 10/12/2026' });
    expect(findOpenByTicket(db, 'INCM-20261208-00000002')?.id).toBe(id);

    setPending(db, id, { reason: 'Wait app owner', remind_at: '' }, 'Raihan');
    expect(notesOf(db, id).at(-1)?.body).toBe('Pending updated: Wait app owner');
    setPending(db, id, { reason: '', remind_at: '' }, 'Raihan'); // a reason is required
    expect(item.pending_reason).toBe('Wait app owner');

    resumeItem(db, id, 'Raihan');
    expect(item).toMatchObject({ status: 'open', pending_reason: '', remind_at: '' });
  });

  it('pending can be closed directly; reopen only from closed', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: 'Vendor checking', remind_at: '2026-12-10' }, 'Raihan');
    reopenItem(db, id, 'Raihan');
    expect(item.status).toBe('pending');
    closeItem(db, id, 'Raihan');
    expect(item).toMatchObject({ status: 'closed', pending_reason: '', remind_at: '' });
    setPending(db, id, { reason: 'x', remind_at: '' }, 'Raihan');
    expect(item.status).toBe('closed');
  });

  it('remind date: quiet before it, flagged on it until someone updates, then back to the 48h rule', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: 'Deployment next Thursday', remind_at: '2026-12-17' }, 'Raihan');
    expect(followUp(item, Date.parse('2026-12-16T22:00:00+07:00'))).toBeNull(); // 8 days quiet, before the date
    at('2026-12-17T00:30:00+07:00');
    expect(followUp(item)).toBe('remind');
    addNote(db, id, { author: 'Dimas', body: 'Deployment done, monitoring' });
    expect(followUp(item)).toBeNull();
    expect(followUp(item, Date.parse('2026-12-19T01:00:00+07:00'))).toBe('stale');
  });

  it('"no follow-up" (takedown) is never flagged, except on a remind date', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: 'Takedown', remind_at: '', quiet: true }, 'Raihan');
    expect(item.follow_up).toBe('none');
    expect(notesOf(db, id).at(-1)?.body).toBe('Set to pending: Takedown · no follow-up');
    expect(followUp(item, Date.parse('2027-03-01T10:00:00+07:00'))).toBeNull();
    setPending(db, id, { reason: 'Takedown', remind_at: '2026-12-20', quiet: true }, 'Raihan');
    expect(followUp(item, Date.parse('2026-12-20T10:00:00+07:00'))).toBe('remind');
    resumeItem(db, id, 'Raihan');
    expect(item.follow_up).toBe('');
  });

  it('pending without a remind date uses the 48h rule', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: 'Wait app owner', remind_at: '' }, 'Raihan');
    expect(isStale(item, Date.parse('2026-12-10T09:00:00+07:00'))).toBe(false);
    expect(followUp(item, Date.parse('2026-12-10T11:00:00+07:00'))).toBe('stale');
  });
});

describe('export', () => {
  it('HO text: pending first, then open, latest N updates as "> " lines', () => {
    const db = emptyDB();
    const a = createItem(db, { subject: '[Alert] Disk 90% on host-x', ticket_id: 'INCM-20261208-00000001', raised_by: 'Haidar' });
    const b = createItem(db, { subject: '[RCA] Login timeout | INCM-20261208-00000003', ticket_id: 'INCM-20261208-00000003', raised_by: 'Haidar' });
    const c = createItem(db, { subject: 'Old one', ticket_id: '', raised_by: 'Haidar' });
    at('2026-12-08T16:30:00+07:00');
    addNote(db, a, { author: 'Raihan', body: 'Sudah FU' });
    addNote(db, a, { author: 'Raihan', body: 'Cleaned /tmp\nnow 70%' });
    setPending(db, b, { reason: 'Wait app owner', remind_at: '2026-12-10' }, 'Raihan');
    closeItem(db, c, 'Raihan');

    expect(hoText(db, Date.now(), 1)).toBe(
      [
        'HO Shift 2 ke Shift 3 (08/12/2026) :',
        '',
        'Pending :',
        '',
        '1. [RCA] Login timeout | INCM-20261208-00000003',
        '> Pending: Wait app owner (remind 10/12)',
        '',
        'HO :',
        '',
        '1. [Alert] Disk 90% on host-x | INCM-20261208-00000001',
        '> 08/12 16:30: Cleaned /tmp',
        '  now 70%',
        '',
      ].join('\n'),
    );
    expect(hoText(db, Date.now(), 0)).toContain('> 08/12 16:30: Sudah FU');

    const sheets = xlsxSheets(db, '2026-12-01');
    expect(sheets.map((s) => [s.name, s.rows.length])).toEqual([['HO', 1], ['Pending', 1], ['Closed', 1], ['Timeline', 7]]);
    expect(sheets[1].rows[0]).toContain('Wait app owner');
    expect(xlsxSheets(db, '2026-12-09')[2].rows).toHaveLength(0);
  });
});

describe('extra notes', () => {
  it('saved text is appended to the HO text; saving the same text again changes nothing', () => {
    const db = emptyDB();
    createItem(db, { subject: 'Disk 90% on host-x', ticket_id: 'INCM-20261208-00000001', raised_by: 'Haidar' });
    expect(hoText(db)).not.toContain('CRQ');
    setExtra(db, 'CRQ :\nCRQ000000000001 => done  \n\n', 'Raihan');
    expect(db.extras).toHaveLength(1);
    expect(db.extras[0]).toMatchObject({ body: 'CRQ :\nCRQ000000000001 => done', updated_by: 'Raihan' });
    expect(hoText(db).trimEnd().endsWith('CRQ :\nCRQ000000000001 => done')).toBe(true);
    const at = db.extras[0].updated_at;
    setExtra(db, 'CRQ :\nCRQ000000000001 => done', 'Someone else');
    expect(db.extras[0]).toMatchObject({ updated_at: at, updated_by: 'Raihan' });
    setExtra(db, '', 'Raihan');
    expect(hoText(db)).not.toContain('CRQ');
  });
});

describe('ack', () => {
  const ms = (iso: string) => Date.parse(iso);

  it('windows open at 06:00, 14:00 and 22:00 WIB', () => {
    expect(ackWindowStart(ms('2026-12-09T14:30:00+07:00'))).toBe(ms('2026-12-09T14:00:00+07:00'));
    expect(ackWindowStart(ms('2026-12-09T21:59:00+07:00'))).toBe(ms('2026-12-09T14:00:00+07:00'));
    expect(ackWindowStart(ms('2026-12-09T22:00:00+07:00'))).toBe(ms('2026-12-09T22:00:00+07:00'));
    expect(ackWindowStart(ms('2026-12-10T05:59:00+07:00'))).toBe(ms('2026-12-09T22:00:00+07:00'));
    expect(ackWindowStart(ms('2026-12-10T06:00:00+07:00'))).toBe(ms('2026-12-10T06:00:00+07:00'));
    expect(ackWindowStart(ms('2026-12-10T13:59:00+07:00'))).toBe(ms('2026-12-10T06:00:00+07:00'));
  });

  it('needs ack until acked in the current window, then again when the next window opens; pending and closed never', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'Disk 90%', ticket_id: '', raised_by: 'Haidar' });
    const item = db.items[0];
    expect(needsAck(item, ms('2026-12-09T10:00:00+07:00'))).toBe(true); // never acked
    vi.setSystemTime(ms('2026-12-09T14:20:00+07:00'));
    const before = item.last_activity_at;
    ackItem(db, id, 'Raihan');
    expect(item).toMatchObject({ acked_at: '2026-12-09T14:20:00+07:00', acked_by: 'Raihan', last_activity_at: before });
    expect(notesOf(db, id)).toHaveLength(1); // no timeline entry
    expect(needsAck(item, ms('2026-12-09T14:25:00+07:00'))).toBe(false);
    expect(needsAck(item, ms('2026-12-09T21:00:00+07:00'))).toBe(false); // still covers the rest of this window
    expect(needsAck(item, ms('2026-12-09T22:00:00+07:00'))).toBe(true); // next window opened
    setPending(db, id, { reason: 'Wait app owner', remind_at: '' }, 'Raihan');
    expect(needsAck(item, ms('2026-12-09T22:00:00+07:00'))).toBe(false);
    closeItem(db, id, 'Raihan');
    expect(needsAck(item, ms('2026-12-09T22:00:00+07:00'))).toBe(false);
  });

  it('ack all: acks every open issue that needs it, skips pending, closed and already acked', () => {
    const db = emptyDB();
    const a = createItem(db, { subject: 'A', ticket_id: '', raised_by: 'Haidar' });
    const b = createItem(db, { subject: 'B', ticket_id: '', raised_by: 'Haidar' });
    const c = createItem(db, { subject: 'C', ticket_id: '', raised_by: 'Haidar' });
    const d = createItem(db, { subject: 'D', ticket_id: '', raised_by: 'Haidar' });
    vi.setSystemTime(ms('2026-12-09T14:20:00+07:00'));
    ackItem(db, a, 'Raihan');
    setPending(db, b, { reason: 'Wait', remind_at: '' }, 'Raihan');
    closeItem(db, c, 'Raihan');
    expect(ackAll(db, 'Naufal')).toBe(1); // only D
    const by = (id: string) => db.items.find((i) => i.id === id)!;
    expect(by(d)).toMatchObject({ acked_by: 'Naufal', acked_at: '2026-12-09T14:20:00+07:00' });
    expect(by(a).acked_by).toBe('Raihan');
    expect(by(b).acked_at).toBe('');
    expect(ackAll(db, 'Naufal')).toBe(0);
  });
});

describe('support deploy', () => {
  const ms = (iso: string) => Date.parse(iso);
  const input = { ref: ' CRQ000000000001 ', email: 'Deploy checkout fix', notes: 'Shift 3 executes\n', exec_date: '2026-12-10' };

  it('open until its date has passed or it has a result', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-09T14:00:00+07:00'));
    const id = saveDeploy(db, null, input, 'Haidar');
    const d = db.deploys[0];
    expect(d).toMatchObject({ id, ref: 'CRQ000000000001', notes: 'Shift 3 executes', outcome: '', created_by: 'Haidar' });
    expect(isDeployClosed(d, ms('2026-12-09T23:30:00+07:00'))).toBe(false);
    expect(isDeployClosed(d, ms('2026-12-10T05:00:00+07:00'))).toBe(false); // still the execution date (S3 runs past midnight)
    expect(isDeployClosed(d, ms('2026-12-11T00:00:00+07:00'))).toBe(true); // date passed
    setDeployOutcome(db, id, 'success_note', ' Rolled back once, then ok ', 'Naufal');
    expect(d).toMatchObject({ outcome: 'success_note', outcome_note: 'Rolled back once, then ok', outcome_by: 'Naufal' });
    expect(isDeployClosed(d, ms('2026-12-09T15:00:00+07:00'))).toBe(true); // result set before the date
  });

  it('rescheduling moves the date, clears the result and logs it in the notes', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-10T08:00:00+07:00'));
    const id = saveDeploy(db, null, input, 'Haidar');
    setDeployOutcome(db, id, 'canceled', 'Not ready', 'Naufal');
    rescheduleDeploy(db, id, '2026-12-14', 'Waiting approval', 'Raihan');
    expect(db.deploys[0]).toMatchObject({ exec_date: '2026-12-14', outcome: '', outcome_note: '' });
    expect(db.deploys[0].notes).toBe('Shift 3 executes\n10/12 Raihan: Rescheduled 10/12 -> 14/12, Waiting approval');
    expect(isDeployClosed(db.deploys[0], Date.now())).toBe(false);
    rescheduleDeploy(db, id, '2026-12-14', '', 'Raihan'); // same date: nothing happens
    expect(db.deploys[0].notes.split('\n')).toHaveLength(2);
    saveDeploy(db, id, { ...input, ref: 'SR123' }, 'Raihan');
    expect(db.deploys[0].ref).toBe('SR123');
    deleteDeploy(db, id);
    expect(db.deploys).toHaveLength(0);
  });

  it('HO text lists only open deployments, soonest first', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-09T14:00:00+07:00'));
    saveDeploy(db, null, { ref: 'CRQ2', email: 'Second', notes: 'bring rollback plan', exec_date: '2026-12-11' }, 'A');
    saveDeploy(db, null, { ref: 'CRQ1', email: 'First', notes: '', exec_date: '2026-12-10' }, 'A');
    const done = saveDeploy(db, null, { ref: 'CRQ0', email: 'Done', notes: '', exec_date: '2026-12-10' }, 'A');
    setDeployOutcome(db, done, 'success', '', 'A');
    saveDeploy(db, null, { ref: 'CRQ-1', email: 'Past', notes: '', exec_date: '2026-12-08' }, 'A');
    const text = hoText(db, Date.now());
    expect(text).toContain('Support Deployment :\n\n1. CRQ1 => 10/12\nTitle: First\n\n2. CRQ2 => 11/12\nTitle: Second\n> bring rollback plan\n');
    expect(text).not.toContain('CRQ0');
    expect(text).not.toContain('CRQ-1');
    expect(hoText(emptyDB())).not.toContain('Support Deployment');
  });
});
