import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCsv, parseTable, toCsv } from './csv';
import { addNote, closeItem, createItem, deleteNote, editItem, editNote, findOpenByTicket, importRows, reopenItem } from './ops';
import { diffRows } from './store';
import { isStale, lastUpdate, notesOf } from './selectors';
import { shiftAt, wibIso } from './shift';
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
