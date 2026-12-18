import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCsv, parseTable, toCsv } from './csv';
import { addUpdate, parseScheduleCsv, clearSchedule, removePerson, importSchedule, generateNextWeek, saveShift, shiftTeam, setShiftPeople, ackAll, ackItem, addNote, deleteDeploy, rescheduleDeploy, restoreDeploy, saveDeploy, setDeployOutcome, closeItem, createItem, deleteNote, editItem, editNote, findClosedByTicket, findOpenByTicket, importRows, reopenItem, resumeItem, setExtra, setPending } from './ops';
import { hoText, xlsxSheets } from './export';
import { demoData } from './demo';
import { diffRows, sheetsStore } from './store';
import { shortName, leaveOn, workingOn, closedIn, followUp, isDeployClosed, isOffDay, isStale, lastUpdate, needsAck, needsResult, notesOf, peopleOn, sameName, weekOf, searchNotes, snippet } from './selectors';
import { ackWindowStart, shiftAt, wibIso } from './shift';
import { emptyDB, mutateDB, type Backend } from './storage';
import { ConflictError, SaveStopped } from './merge';
import { extractTicket, parseEmailSnippet, parseNewIssueHash } from './quickParse';
import { TABLES, type DB } from './types';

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

    deleteNote(db, db.notes.at(-1)!.id, 'B');
    expect(db.notes.map((n) => n.body)).toEqual(['Issue created', 'real FU', expect.stringMatching(/^Entry by \w+, \d\d\/\d\d \d\d:\d\d, deleted$/)]);
    expect(db.notes.at(-1)).toMatchObject({ kind: 'system', author: 'B' });
    expect(db.items[0].last_activity_at).toBe('2026-12-09T10:00:00+07:00');
    expect(isStale(db.items[0])).toBe(true);

    deleteNote(db, db.notes[0].id, 'B'); // automatic entry: refused
    expect(db.notes).toHaveLength(3);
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

describe('48h clock', () => {
  const make = () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    return { db, id, item: db.items[0] };
  };

  it('editing the issue does not count as an update; a written update does', () => {
    const { db, id, item } = make();
    vi.setSystemTime(Date.parse('2026-12-11T09:00:00+07:00'));
    editItem(db, id, { subject: 'fixed typo', ticket_id: 'T', raised_by: 'B' }, 'A');
    expect(followUp(item)).toBe('stale');
    addNote(db, id, { author: 'A', body: 'FU' });
    expect(followUp(item)).toBeNull();
  });

  it('going back to open or reopening counts from the newest written update', () => {
    const { db, id, item } = make();
    vi.setSystemTime(Date.parse('2026-12-11T09:00:00+07:00'));
    setPending(db, id, { reason: 'Wait', remind_at: '' }, 'A');
    expect(followUp(item)).toBeNull(); // pending without a date restarts the 48h
    resumeItem(db, id, 'A');
    expect(followUp(item)).toBe('stale');
    closeItem(db, id, 'A');
    expect(item.last_activity_at).toBe('2026-12-11T09:00:00+07:00');
    reopenItem(db, id, 'A');
    expect(followUp(item)).toBe('stale');
  });

  it('a reminder set for today is flagged today, and editing does not clear it', () => {
    const { db, id, item } = make();
    vi.setSystemTime(Date.parse('2026-12-11T09:00:00+07:00'));
    setPending(db, id, { reason: 'Deploy', remind_at: '2026-12-11' }, 'A');
    editItem(db, id, { subject: 'y', ticket_id: '', raised_by: 'A' }, 'A');
    expect(followUp(item)).toBe('remind');
    addNote(db, id, { author: 'A', body: 'done' });
    expect(followUp(item)).toBeNull();
  });

  it('deleting an update on a pending issue keeps the time it was set to pending', () => {
    const { db, id, item } = make();
    vi.setSystemTime(Date.parse('2026-12-11T09:00:00+07:00'));
    setPending(db, id, { reason: 'Wait', remind_at: '' }, 'A');
    vi.setSystemTime(Date.parse('2026-12-12T09:00:00+07:00'));
    addNote(db, id, { author: 'A', body: 'oops' });
    deleteNote(db, db.notes.at(-1)!.id, 'A');
    expect(item.last_activity_at).toBe('2026-12-11T09:00:00+07:00');
  });
});

describe('closed filter', () => {
  it('splits closed issues by calendar month, across a year boundary', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    closeItem(db, id, 'A');
    const jan = Date.parse('2027-01-01T00:30:00+07:00');
    expect(closedIn(db.items[0], 'this-month')).toBe(true);
    expect(closedIn(db.items[0], 'this-month', jan)).toBe(false);
    expect(closedIn(db.items[0], 'last-month', jan)).toBe(true);
    expect(closedIn(db.items[0], 'all', jan)).toBe(true);
  });
});

describe('export shift', () => {
  it('is automatic, or can be overridden to the shift that just ended', () => {
    const ms = Date.parse('2026-12-09T07:05:00+07:00');
    const head = (from?: 1 | 2 | 3, t = ms) => hoText(emptyDB(), t, 3, from).split('\n')[0];
    expect(head()).toBe('HO Shift 3 ke Shift 1 (08/12/2026) :'); // first 30 minutes: the shift that just ended
    expect(head(undefined, ms + 25 * 60_000)).toBe('HO Shift 1 ke Shift 2 (09/12/2026) :');
    expect(head(3)).toBe('HO Shift 3 ke Shift 1 (08/12/2026) :');
    expect(head(2)).toBe('HO Shift 2 ke Shift 3 (08/12/2026) :');
    expect(head(1)).toBe('HO Shift 1 ke Shift 2 (09/12/2026) :');
  });
});

describe('sample data', () => {
  it('shows every case, on any day of the month', () => {
    for (const day of ['2026-12-01T00:30:00+07:00', '2026-12-31T23:30:00+07:00']) {
      vi.setSystemTime(Date.parse(day));
      const db = demoData('Local user');
      expect(db.items.filter((i) => followUp(i))).toHaveLength(4);
      expect(db.items.filter((i) => closedIn(i, 'last-month')).length).toBeGreaterThan(0);
      expect(db.deploys.filter((d) => needsResult(d))).toHaveLength(1);
    }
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

  /** A stand-in for the Google Sheet. `hooks.beforeWrite` runs once, just before the next save is written. */
  function fakeSheet() {
    const tabs: Record<string, string[][]> = Object.fromEntries(Object.values(TABLES).map((t) => [t.tab, [[...t.cols]]]));
    const names = Object.keys(tabs);
    const hooks: { beforeWrite: (() => Promise<unknown>) | null; failAfterWrite: boolean } = { beforeWrite: null, failAfterWrite: false };
    const texts = (row: { values: { userEnteredValue?: { stringValue: string } }[] }) => row.values.map((v) => v.userEnteredValue?.stringValue ?? '');
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      const path = decodeURIComponent(url.split('/spreadsheets/SHEET')[1]);
      const body = init?.body ? JSON.parse(init.body) : null;
      const reply = (x: unknown) => ({ ok: true, json: async () => structuredClone(x) });
      if (path.startsWith('?fields')) return reply({ sheets: names.map((title, i) => ({ properties: { title, sheetId: i + 10 } })) });
      if (path.startsWith('/values:batchGet')) return reply({ valueRanges: Object.values(TABLES).map((t) => ({ values: tabs[t.tab] })) });
      if (path === ':batchUpdate') {
        const hook = hooks.beforeWrite;
        hooks.beforeWrite = null;
        await hook?.();
        for (const { updateCells: u, appendCells: a } of body.requests) {
          if (a) tabs[names[a.sheetId - 10]].push(...a.rows.map(texts));
          else {
            const row = (tabs[names[u.range.sheetId - 10]][u.range.startRowIndex] ??= []);
            texts(u.rows[0]).forEach((v, i) => (row[u.range.startColumnIndex + i] = v));
          }
        }
        if (hooks.failAfterWrite) {
          hooks.failAfterWrite = false;
          throw new TypeError('Failed to fetch');
        }
        return reply({});
      }
      throw new Error('unexpected call ' + path);
    });
    const me = sheetsStore('SHEET', () => 'token');
    const teammate = sheetsStore('SHEET', () => 'token');
    return { tabs, hooks, me, teammate };
  }

  it('two people changing the same issue in the same second: closing it is not undone by an update', async () => {
    const { hooks, me, teammate } = fakeSheet();
    try {
      let id = '';
      await me.mutate((db) => void (id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' })));
      hooks.beforeWrite = () => teammate.mutate((db) => closeItem(db, id, 'B'));
      await me.mutate((db) => addNote(db, id, { author: 'A', body: 'still checking' }));
      const db = await me.load();
      expect(db.items[0]).toMatchObject({ status: 'closed', closed_by: 'B' });
      expect(db.notes.map((n) => n.body)).toEqual(['Issue created', 'Issue closed', 'still checking']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('editing an entry while a teammate deletes it does not bring it back', async () => {
    const { hooks, me, teammate } = fakeSheet();
    try {
      let id = '';
      await me.mutate((db) => {
        id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
        addNote(db, id, { id: 'n1', author: 'A', body: 'old' });
      });
      hooks.beforeWrite = () => teammate.mutate((db) => deleteNote(db, 'n1', 'B'));
      await me.mutate((db) => editNote(db, 'n1', { body: 'new' }, 'A'));
      expect((await me.load()).notes.map((n) => n.body)).toEqual(['Issue created', 'Entry by A, 08/12 10:00, deleted']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('connection lost after Google saved it: saving again does not add it twice', async () => {
    const { hooks, me } = fakeSheet();
    const twice = async (fn: (db: DB) => void) => {
      hooks.failAfterWrite = true;
      await expect(me.mutate(fn)).rejects.toThrow('Failed to fetch');
      return me.mutate(fn);
    };
    try {
      await twice((db) => void createItem(db, { id: 'i1', subject: 'x', ticket_id: 'INCM-1', raised_by: 'A' }));
      await twice((db) => addNote(db, 'i1', { id: 'n1', author: 'A', body: 'update' }));
      const db = await twice((d) => void saveDeploy(d, 'd1', { ref: 'CRQ1', email: '', notes: '', exec_date: '2026-12-10' }, 'A'));
      expect([db.items.length, db.notes.length, db.deploys.length]).toEqual([1, 2, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a teammate deleting a row during our save does not make us overwrite another row', async () => {
    const { hooks, me, teammate } = fakeSheet();
    try {
      await me.mutate((db) => {
        const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
        for (const body of ['first', 'second', 'third']) addNote(db, id, { author: 'A', body });
      });
      const noteId = (db: DB, body: string) => db.notes.find((n) => n.body === body)!.id;
      hooks.beforeWrite = () => teammate.mutate((db) => deleteNote(db, noteId(db, 'first'), 'B'));
      await me.mutate((db) => editNote(db, noteId(db, 'second'), { body: 'second, edited' }, 'A'));
      await teammate.mutate((db) => addNote(db, db.items[0].id, { author: 'B', body: 'fourth' }));
      const db = await me.load();
      expect(db.notes.map((n) => n.body)).toEqual(['Issue created', 'second, edited', 'third', 'Entry by A, 08/12 10:00, deleted', 'fourth']);
      expect(db.items).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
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

describe('two people editing the same thing', () => {
  const clashOf = (fn: () => void) => {
    try {
      fn();
    } catch (e) {
      if (e instanceof ConflictError) return e.theirs;
      throw e;
    }
    return null;
  };

  it('notes: asks when someone saved since you started, not otherwise', () => {
    const db = emptyDB();
    setExtra(db, 'first', 'A', '');
    expect(clashOf(() => setExtra(db, 'mine', 'B', ''))).toEqual({ body: 'first' });
    expect(db.extras[0].body).toBe('first');
    expect(clashOf(() => setExtra(db, 'first', 'B', ''))).toBeNull(); // the same text
    setExtra(db, 'mine', 'B', 'first');
    expect(db.extras[0].body).toBe('mine');
  });

  it('deployment: different fields are both kept, the same field asks, a deleted one does not come back', () => {
    const db = emptyDB();
    const base = { ref: 'CRQ1', email: 'Mail', notes: '', exec_date: '2026-12-10' };
    const id = saveDeploy(db, null, base, 'A');
    saveDeploy(db, id, { ...base, notes: 'theirs' }, 'B', base);
    saveDeploy(db, id, { ...base, exec_date: '2026-12-12' }, 'A', base);
    expect(db.deploys[0]).toMatchObject({ notes: 'theirs', exec_date: '2026-12-12' });
    expect(clashOf(() => saveDeploy(db, id, { ...base, notes: 'mine' }, 'A', base))).toEqual({ notes: 'theirs' });
    setDeployOutcome(db, id, 'success', '', 'B', '');
    expect(clashOf(() => setDeployOutcome(db, id, 'canceled', 'not ready', 'A', ''))).toEqual({ outcome: 'Success' });
    expect(clashOf(() => setDeployOutcome(db, id, 'success', '', 'A', ''))).toBeNull();
    const seen = db.deploys[0].outcome_at;
    at('2026-12-08T11:00:00+07:00');
    deleteDeploy(db, id, 'B');
    expect(() => saveDeploy(db, id, base, 'A', base, seen)).toThrow(SaveStopped);
    expect(db.deploys[0].outcome).toBe('deleted');
  });

  it('issue: details, pending and timeline entries', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    const base = { subject: 'x', ticket_id: '', raised_by: 'A' };
    editItem(db, id, { ...base, ticket_id: 'INCM-1' }, 'B', base);
    editItem(db, id, { ...base, subject: 'y' }, 'A', base);
    expect(db.items[0]).toMatchObject({ subject: 'y', ticket_id: 'INCM-1' });
    expect(clashOf(() => editItem(db, id, { ...base, subject: 'z' }, 'B', base))).toEqual({ subject: 'y' });

    const none = { reason: '', remind_at: '', remind_time: '', quiet: false };
    setPending(db, id, { ...none, reason: 'Vendor' }, 'A', none);
    expect(clashOf(() => setPending(db, id, { ...none, reason: 'App owner' }, 'B', none))).toEqual({ reason: 'Vendor' });
    const seen = { ...none, reason: 'Vendor' };
    setPending(db, id, { ...seen, remind_at: '2026-12-14', remind_time: '09:00' }, 'B', seen);
    setPending(db, id, { ...seen, quiet: true }, 'A', seen);
    expect(db.items[0]).toMatchObject({ pending_reason: 'Vendor', remind_at: '2026-12-14', remind_time: '09:00', follow_up: 'none' });
    closeItem(db, id, 'B');
    expect(() => setPending(db, id, { ...none, reason: 'late' }, 'A', none)).toThrow('B closed this issue');
    reopenItem(db, id, 'B');

    addNote(db, id, { id: 'n1', author: 'A', body: 'old' });
    editNote(db, 'n1', { body: 'theirs' }, 'B', { body: 'old', author: 'A' });
    expect(clashOf(() => editNote(db, 'n1', { body: 'mine' }, 'A', { body: 'old', author: 'A' }))).toEqual({ body: 'theirs' });
  });
});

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

  it('remind time: quiet until that time, then flagged until an update after it', () => {
    const { db, id, item } = make();
    setPending(db, id, { reason: 'Deploy', remind_at: '2026-12-08', remind_time: '14:00' }, 'Raihan');
    expect(notesOf(db, id).at(-1)?.body).toBe('Set to pending: Deploy · remind 08/12/2026 14:00');
    at('2026-12-08T13:00:00+07:00');
    addNote(db, id, { author: 'A', body: 'too early to count' });
    expect(followUp(item, Date.parse('2026-12-08T13:59:00+07:00'))).toBeNull();
    at('2026-12-08T14:00:00+07:00');
    expect(followUp(item)).toBe('remind');
    expect(hoText(db)).toContain('> Pending: Deploy (remind 08/12 14:00)');
    at('2026-12-08T14:05:00+07:00');
    addNote(db, id, { author: 'A', body: 'done' });
    expect(followUp(item)).toBeNull();
    setPending(db, id, { reason: 'Deploy', remind_at: '', remind_time: '15:00' }, 'Raihan'); // a time needs a date
    expect(item.remind_time).toBe('');
    setPending(db, id, { reason: 'Deploy', remind_at: '2026-12-09', remind_time: '15:00' }, 'Raihan');
    resumeItem(db, id, 'Raihan');
    expect(item.remind_time).toBe('');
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
        'Closed this shift :',
        '',
        '1. Old one',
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

describe('closed issue', () => {
  it('keeps its timeline locked until reopened; the details can still be corrected', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'typo', ticket_id: '', raised_by: 'A' });
    addNote(db, id, { id: 'n1', author: 'A', body: 'text' });
    closeItem(db, id, 'A');
    expect(() => editNote(db, 'n1', { body: 'other' }, 'A')).toThrow('closed');
    expect(() => deleteNote(db, 'n1', 'A')).toThrow('closed');
    expect(db.notes.find((n) => n.id === 'n1')?.body).toBe('text');
    const { closed_at, closed_by } = db.items[0];
    editItem(db, id, { subject: 'fixed', ticket_id: '', raised_by: 'A' }, 'B');
    expect(db.items[0]).toMatchObject({ subject: 'fixed', status: 'closed', closed_at, closed_by });
    reopenItem(db, id, 'A');
    editNote(db, 'n1', { body: 'other' }, 'A');
    expect(db.notes.find((n) => n.id === 'n1')?.body).toBe('other');
  });
});

describe('what changed this shift', () => {
  it('marks new and updated issues and deployments since the shift started', () => {
    const db = emptyDB();
    at('2026-12-08T08:00:00+07:00');
    const a = createItem(db, { subject: 'old, updated', ticket_id: '', raised_by: 'A' });
    createItem(db, { subject: 'old, untouched', ticket_id: '', raised_by: 'A' });
    const c = createItem(db, { subject: 'old, only renamed', ticket_id: '', raised_by: 'A' });
    const d = createItem(db, { subject: 'old, now pending', ticket_id: '', raised_by: 'A' });
    const dep = saveDeploy(db, null, { ref: 'CRQ1', email: '', notes: '', exec_date: '2026-12-10' }, 'A');
    saveDeploy(db, null, { ref: 'CRQ2', email: '', notes: '', exec_date: '2026-12-10' }, 'A');
    at('2026-12-08T16:00:00+07:00');
    addNote(db, a, { author: 'A', body: 'FU' });
    editItem(db, c, { subject: 'old, renamed', ticket_id: '', raised_by: 'A' }, 'A');
    setPending(db, d, { reason: 'Vendor', remind_at: '' }, 'A');
    createItem(db, { subject: 'brand new', ticket_id: '', raised_by: 'A' });
    saveDeploy(db, dep, { ref: 'CRQ1', email: 'x', notes: '', exec_date: '2026-12-10' }, 'A');
    const marked = hoText(db, Date.now(), 3, undefined, true);
    for (const s of ['. [UPDATED] old, updated', '. old, untouched', '. old, renamed', '. [UPDATED] old, now pending', '. [NEW] brand new', '. [UPDATED] CRQ1', '. CRQ2']) expect(marked).toContain(s);
    expect(hoText(db)).not.toContain('[NEW]');
    // Exported late: still everything since the chosen shift started.
    at('2026-12-08T23:10:00+07:00');
    expect(hoText(db, Date.now(), 3, undefined, true)).toContain('[NEW] brand new');
    at('2026-12-08T23:40:00+07:00');
    expect(hoText(db, Date.now(), 3, undefined, true)).not.toContain('[NEW]');
    expect(hoText(db, Date.now(), 3, 2, true)).toContain('[NEW] brand new');
  });
});

describe('search and closed tickets', () => {
  it('finds words in updates, newest first, but not in automatic entries', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    addNote(db, id, { author: 'A', body: 'Restart Host-9 done' });
    addNote(db, id, { author: 'A', body: 'host-9 is full again' });
    expect(searchNotes(db, 'host-9').get(id)?.body).toBe('host-9 is full again');
    expect(searchNotes(db, 'issue created').size).toBe(0);
    expect(snippet('Restart Host-9 done', 'host-9')).toEqual(['Restart ', 'Host-9', ' done']);
    expect(snippet('a'.repeat(50) + 'host', 'host', 10)![0]).toBe('…' + 'a'.repeat(10));
    expect(snippet('abc', 'zzz')).toBeNull();
  });

  it('finds the latest closed issue with the same ticket', () => {
    const db = emptyDB();
    const make = () => createItem(db, { subject: 'x', ticket_id: 'INCM-1', raised_by: 'A' });
    const first = make();
    closeItem(db, first, 'A');
    at('2026-12-09T10:00:00+07:00');
    const second = make();
    expect(findClosedByTicket(db, ' INCM-1 ')?.id).toBe(first);
    closeItem(db, second, 'A');
    expect(findClosedByTicket(db, 'INCM-1')?.id).toBe(second);
    expect(findClosedByTicket(db, '')).toBeUndefined();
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
    expect(needsAck(item, ms('2026-12-09T10:00:00+07:00'))).toBe(true); // only acked by creating it, in an earlier window
    expect(needsAck(item, ms('2026-12-08T13:59:00+07:00'))).toBe(false);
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
    expect(by(b).acked_by).toBe('Haidar'); // only from creating it
    expect(ackAll(db, 'Naufal')).toBe(0);
  });
});

describe('support deploy', () => {
  const ms = (iso: string) => Date.parse(iso);
  const input = { ref: ' CRQ000000000001 ', email: 'Deploy checkout fix', notes: 'Shift 3 executes\n', exec_date: '2026-12-10' };

  it('open until it has a result, even after its date has passed', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-09T14:00:00+07:00'));
    const id = saveDeploy(db, null, input, 'Haidar');
    const d = db.deploys[0];
    expect(d).toMatchObject({ id, ref: 'CRQ000000000001', notes: 'Shift 3 executes', outcome: '', created_by: 'Haidar' });
    expect(needsResult(d, ms('2026-12-10T23:30:00+07:00'))).toBe(false); // still the execution date
    expect(needsResult(d, ms('2026-12-11T06:59:00+07:00'))).toBe(false); // shift 3 is still executing it
    expect(needsResult(d, ms('2026-12-11T07:00:00+07:00'))).toBe(true);
    expect(isDeployClosed(d)).toBe(false);
    setDeployOutcome(db, id, 'success_note', ' Rolled back once, then ok ', 'Naufal');
    expect(d).toMatchObject({ outcome: 'success_note', outcome_note: 'Rolled back once, then ok', outcome_by: 'Naufal' });
    expect(isDeployClosed(d)).toBe(true);
    expect(needsResult(d, ms('2026-12-11T07:00:00+07:00'))).toBe(false);
  });

  it('rescheduling moves the date, clears the result and logs it in the notes', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-10T08:00:00+07:00'));
    const id = saveDeploy(db, null, input, 'Haidar');
    setDeployOutcome(db, id, 'canceled', 'Not ready', 'Naufal');
    rescheduleDeploy(db, id, '2026-12-14', 'Waiting approval', 'Raihan');
    expect(db.deploys[0]).toMatchObject({ exec_date: '2026-12-14', outcome: '', outcome_note: '' });
    expect(db.deploys[0].notes).toBe('Shift 3 executes\n10/12 Raihan: Rescheduled 10/12 -> 14/12, Waiting approval');
    expect(isDeployClosed(db.deploys[0])).toBe(false);
    rescheduleDeploy(db, id, '2026-12-14', '', 'Raihan'); // same date: nothing happens
    expect(db.deploys[0].notes.split('\n')).toHaveLength(2);
    saveDeploy(db, id, { ...input, ref: 'SR123' }, 'Raihan');
    expect(db.deploys[0].ref).toBe('SR123');
    expect(hoText(db)).toContain('SR123');
    setDeployOutcome(db, id, 'failed', 'Rolled back', 'Naufal');
    expect(isDeployClosed(db.deploys[0])).toBe(true);
    deleteDeploy(db, id, 'Raihan');
    deleteDeploy(db, id, 'Someone else'); // already deleted
    expect(db.deploys[0]).toMatchObject({ outcome: 'deleted', outcome_by: 'Raihan', outcome_note: 'Result before: Failed: Rolled back' });
    expect(hoText(db)).not.toContain('SR123');
    restoreDeploy(db, id);
    expect(db.deploys[0]).toMatchObject({ outcome: '', outcome_note: '' });
    expect(isDeployClosed(db.deploys[0])).toBe(false);
  });

  it('HO text lists deployments without a result, oldest date first', () => {
    const db = emptyDB();
    vi.setSystemTime(ms('2026-12-09T14:00:00+07:00'));
    saveDeploy(db, null, { ref: 'CRQ2', email: 'Second', notes: 'bring rollback plan', exec_date: '2026-12-11' }, 'A');
    saveDeploy(db, null, { ref: 'CRQ1', email: 'First', notes: '', exec_date: '2026-12-10' }, 'A');
    const done = saveDeploy(db, null, { ref: 'CRQ0', email: 'Done', notes: '', exec_date: '2026-12-10' }, 'A');
    setDeployOutcome(db, done, 'success', '', 'A');
    saveDeploy(db, null, { ref: 'CRQ-1', email: 'Past', notes: '', exec_date: '2026-12-08' }, 'A');
    const text = hoText(db, Date.now());
    expect(text).toContain('Support Deployment :\n\n1. CRQ-1 => 08/12 (needs result)\nTitle: Past\n\n2. CRQ1 => 10/12\nTitle: First\n\n3. CRQ2 => 11/12\nTitle: Second\n> bring rollback plan\n');
    expect(text).not.toContain('CRQ0');
    expect(hoText(emptyDB())).not.toContain('Support Deployment');
  });
});

describe('team schedule', () => {
  const db = emptyDB();
  db.schedule = [
    { id: 'a', date: '2026-10-05', shift: 'S1', name: 'Zed', status: '', updated_by: '', updated_at: '' },
    { id: 'b', date: '2026-10-05', shift: 'S1', name: 'Amy', status: '', updated_by: '', updated_at: '' },
    { id: 'c', date: '2026-10-10', shift: 'S1', name: 'OFF', status: '', updated_by: '', updated_at: '' },
  ];
  it('lists people sorted, ignores OFF markers', () => {
    expect(peopleOn(db, '2026-10-05', 'S1')).toEqual(['Amy', 'Zed']);
    expect(peopleOn(db, '2026-10-10', 'S1')).toEqual([]);
    expect(isOffDay(db, '2026-10-10', 'S1')).toBe(true);
    expect(isOffDay(db, '2026-10-11', 'S1')).toBe(false);
  });
  it('week is Monday to Sunday', () => {
    expect(weekOf('2026-10-07')[0]).toBe('2026-10-05');
    expect(weekOf('2026-10-11')[6]).toBe('2026-10-11');
    expect(weekOf('2026-10-12')[0]).toBe('2026-10-12');
  });
  it('matches names loosely', () => {
    expect(sameName('Dewi Anggraini Al- Hakim', 'dewi anggraini al-hakim')).toBe(true);
    expect(sameName('', '')).toBe(false);
    expect(sameName('Dewi Hakim', 'Dewi Anggraini Al- Hakim')).toBe(true);
    expect(sameName('Dewi', 'Dewi Anggraini Al- Hakim')).toBe(false); // one word is too loose
    expect(sameName('Dewi Putri', 'Dewi Anggraini Al- Hakim')).toBe(false);
  });
});

describe('schedule editing', () => {
  it('replaces a shift, marks OFF, and clears', () => {
    const db = emptyDB();
    setShiftPeople(db, '2026-10-05', 'S1', ['Amy', ' Zed ', 'Amy'], 'Me');
    expect(peopleOn(db, '2026-10-05', 'S1')).toEqual(['Amy', 'Zed']);
    expect(db.schedule[0]).toMatchObject({ id: '2026-10-05|S1|Amy', updated_by: 'Me' });
    setShiftPeople(db, '2026-10-05', 'S1', ['Amy'], 'Me');
    expect(peopleOn(db, '2026-10-05', 'S1')).toEqual(['Amy']);
    setShiftPeople(db, '2026-10-05', 'S1', ['off'], 'Me');
    expect(isOffDay(db, '2026-10-05', 'S1')).toBe(true);
    setShiftPeople(db, '2026-10-05', 'S1', [], 'Me');
    expect(db.schedule).toHaveLength(0);
  });

  it('rotates S1 → S3 → S2 → S1 for the next week, weekend follows', () => {
    const db = emptyDB();
    for (let d = 5; d <= 9; d++) {
      const date = `2026-10-0${d}`;
      setShiftPeople(db, date, 'S1', ['A'], 'x');
      setShiftPeople(db, date, 'S2', ['B'], 'x');
      setShiftPeople(db, date, 'S3', ['C'], 'x');
    }
    expect(generateNextWeek(db, '2026-10-07', 'Me')).toBe('2026-10-12');
    expect(peopleOn(db, '2026-10-12', 'S3')).toEqual(['A']); // was S1
    expect(peopleOn(db, '2026-10-12', 'S1')).toEqual(['B']); // was S2
    expect(peopleOn(db, '2026-10-16', 'S2')).toEqual(['C']); // was S3
    expect(peopleOn(db, '2026-10-17', 'S2')).toEqual(['C']); // Saturday: S2 team
    expect(peopleOn(db, '2026-10-18', 'S1')).toEqual(['B']); // Sunday: S1 team
    expect(isOffDay(db, '2026-10-17', 'S1')).toBe(true);
    // three weeks later everyone is back where they started
    generateNextWeek(db, '2026-10-12', 'Me');
    generateNextWeek(db, '2026-10-19', 'Me');
    expect(peopleOn(db, '2026-10-26', 'S1')).toEqual(['A']);
  });

  it('does nothing when the source week is empty', () => {
    expect(generateNextWeek(emptyDB(), '2026-10-07', 'Me')).toBeNull();
  });
});

describe('schedule import', () => {
  it('adds new rows, skips existing, ignores untracked shifts, counts bad rows', () => {
    const db = emptyDB();
    const rows = [
      { date: '2026-10-05', shift: 'S1', name: 'Amy' },
      { date: '2026-10-05', shift: 's1', name: ' Zed  Q ' },
      { date: '2026-10-05', shift: 'CM', name: 'Boss' },
      { date: '2026-10-10', shift: 'S1', name: 'off' },
      { date: '05/10/2026', shift: 'S1', name: 'Bad' },
      { date: '2026-10-05', shift: 'S9', name: 'Bad' },
      { date: '2026-10-05', shift: 'S2', name: '' },
    ];
    expect(importSchedule(db, rows, 'Me')).toEqual({ added: 3, existing: 0, updated: 0, ignored: 1, invalid: 3 });
    expect(peopleOn(db, '2026-10-05', 'S1')).toEqual(['Amy', 'Zed Q']);
    expect(isOffDay(db, '2026-10-10', 'S1')).toBe(true);
    expect(importSchedule(db, rows, 'Me')).toMatchObject({ added: 0, existing: 3 });
    expect(db.schedule).toHaveLength(3);
  });
});

describe('remove person', () => {
  it('removes from the date on, keeps earlier days', () => {
    const db = emptyDB();
    for (const d of ['2026-12-10', '2026-12-11', '2026-12-12']) setShiftPeople(db, d, 'S2', ['Amy', 'Zed'], 'x');
    expect(removePerson(db, 'Zed', '2026-12-11')).toBe(2);
    expect(peopleOn(db, '2026-12-10', 'S2')).toEqual(['Amy', 'Zed']);
    expect(peopleOn(db, '2026-12-12', 'S2')).toEqual(['Amy']);
  });
});

describe('leave', () => {
  it('keeps people on leave in the team but not in who works', () => {
    const db = emptyDB();
    setShiftPeople(db, '2026-10-05', 'S1', ['Amy', 'Zed'], 'x', ['Zed']);
    expect(peopleOn(db, '2026-10-05', 'S1')).toEqual(['Amy', 'Zed']);
    expect(leaveOn(db, '2026-10-05', 'S1')).toEqual(['Zed']);
    expect(workingOn(db, '2026-10-05', 'S1')).toEqual(['Amy']);
  });
  it('import marks existing rows as leave, and the rotation drops the mark', () => {
    const db = emptyDB();
    for (let d = 5; d <= 9; d++) setShiftPeople(db, `2026-10-0${d}`, 'S1', ['Amy', 'Zed'], 'x');
    const r = importSchedule(db, [{ date: '2026-10-06', shift: 'S1', name: 'Zed', status: 'leave' }], 'Me');
    expect(r).toMatchObject({ added: 0, updated: 1 });
    expect(leaveOn(db, '2026-10-06', 'S1')).toEqual(['Zed']);
    generateNextWeek(db, '2026-10-06', 'Me');
    expect(leaveOn(db, '2026-10-13', 'S3')).toEqual([]);
    expect(peopleOn(db, '2026-10-13', 'S3')).toEqual(['Amy', 'Zed']);
  });
});

describe('clear schedule', () => {
  it('removes every row', () => {
    const db = emptyDB();
    setShiftPeople(db, '2026-10-05', 'S1', ['A', 'B'], 'x');
    setShiftPeople(db, '2026-10-06', 'S2', ['C'], 'x');
    expect(clearSchedule(db)).toBe(3);
    expect(db.schedule).toEqual([]);
  });
});

describe('schedule csv file', () => {
  it('keeps the status column when reading a file, and import marks leave', () => {
    const text = 'id,date,shift,name,status\n2026-12-07|S1|Amy,2026-12-07,S1,Amy,leave\n2026-12-07|S1|Zed,2026-12-07,S1,Zed,\n';
    const db = emptyDB();
    expect(importSchedule(db, parseScheduleCsv(text), 'Me')).toMatchObject({ added: 2 });
    expect(leaveOn(db, '2026-12-07', 'S1')).toEqual(['Amy']);
    // an older import without the mark gets it on re-import
    const old = emptyDB();
    importSchedule(old, parseScheduleCsv('date,shift,name\n2026-12-07,S1,Amy\n'), 'Me');
    expect(leaveOn(old, '2026-12-07', 'S1')).toEqual([]);
    expect(importSchedule(old, parseScheduleCsv(text), 'Me')).toMatchObject({ added: 1, updated: 1 });
    expect(leaveOn(old, '2026-12-07', 'S1')).toEqual(['Amy']);
  });
});

describe('short names', () => {
  it('keeps short names, initials for the cut-off part of long ones', () => {
    expect(shortName('Mohamad Fahri')).toBe('Mohamad Fahri');
    expect(shortName('Andre Nur Setyawan')).toBe('Andre Nur Setyawan');
    expect(shortName('Habibana Apias Risky')).toBe('Habibana Apias Risky');
    expect(shortName('Muhammad Faishal Khalfani')).toBe('Muhammad Faishal K.');
    expect(shortName('Nino Karlito Parsaulian Simatupang')).toBe('Nino Karlito P. S.');
    expect(shortName('Muhammad Irsyad Rafi Saputra')).toBe('Muhammad I. R. S.');
    expect(shortName('Naufal Husain Al- Thaariq')).toBe('Naufal Husain Al- T.');
    expect(shortName('Muhammad Faishal Khalfani', 14)).toBe('Muhammad F. K.');
    expect(shortName('Muhammad Faishal Khalfani', (s) => s.length <= 40)).toBe('Muhammad Faishal Khalfani'); // wide column: no cut
    expect(shortName('Supercalifragilisticexpialidocious')).toBe('Supercalifragilisticexpialidocious');
  });
});

describe('two people editing one shift', () => {
  const D = '2026-10-05';
  const start = () => {
    const db = emptyDB();
    setShiftPeople(db, D, 'S1', ['Amy', 'Zed'], 'x');
    return { db, base: shiftTeam(db, D, 'S1') };
  };
  it('keeps both when they changed different people', () => {
    const { db, base } = start();
    saveShift(db, D, 'S1', base, { ...base, team: ['Amy', 'Zed', 'Bob'] }, 'A');
    saveShift(db, D, 'S1', base, { team: ['Amy', 'Zed', 'Cid'], leave: ['Zed'], off: false }, 'B');
    expect(shiftTeam(db, D, 'S1')).toEqual({ team: ['Amy', 'Bob', 'Cid', 'Zed'], leave: ['Zed'], off: false });
    expect(db.schedule.find((r) => r.name === 'Amy')!.updated_by).toBe('x');
  });
  it('asks when it is the same person, or OFF against people', () => {
    const { db, base } = start();
    saveShift(db, D, 'S1', base, { ...base, team: ['Amy'] }, 'A'); // Zed removed
    expect(() => saveShift(db, D, 'S1', base, { ...base, leave: ['Zed'] }, 'B')).toThrow(ConflictError);
    saveShift(db, D, 'S1', shiftTeam(db, D, 'S1'), { team: ['Amy', 'Bob'], leave: [], off: false }, 'A');
    expect(() => saveShift(db, D, 'S1', base, { team: [], leave: [], off: true }, 'B')).toThrow(ConflictError);
    saveShift(db, D, 'S1', shiftTeam(db, D, 'S1'), { team: [], leave: [], off: true }, 'B');
    expect(shiftTeam(db, D, 'S1')).toEqual({ team: [], leave: [], off: true });
  });
});

describe('second check fixes', () => {
  it('a written update is refused on a closed issue, but a retry of a saved one is not', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'Typed', author: 'Signed in' });
    expect(db.notes[0].author).toBe('Signed in');
    addUpdate(db, id, { id: 'u1', author: 'A', body: 'one' });
    closeItem(db, id, 'B');
    expect(() => addUpdate(db, id, { id: 'u2', author: 'A', body: 'two' })).toThrow(SaveStopped);
    addUpdate(db, id, { id: 'u1', author: 'A', body: 'one' });
    expect(db.notes.filter((n) => n.kind === 'note')).toHaveLength(1);
  });
  it('rewording the pending reason does not restart the 48h; removing the remind date does', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: '', raised_by: 'A' });
    setPending(db, id, { reason: 'wait', remind_at: '' }, 'A');
    vi.setSystemTime(Date.parse('2026-12-10T11:00:00+07:00'));
    setPending(db, id, { reason: 'wait vendor', remind_at: '' }, 'A');
    expect(followUp(db.items[0])).toBe('stale');
    setPending(db, id, { reason: 'wait vendor', remind_at: '2026-12-20' }, 'A');
    setPending(db, id, { reason: 'wait vendor', remind_at: '' }, 'A');
    expect(followUp(db.items[0])).toBeNull();
  });
  it('finds the same ticket in another case, and can skip the issue itself', () => {
    const db = emptyDB();
    const id = createItem(db, { subject: 'x', ticket_id: 'INCM-1', raised_by: 'A' });
    expect(findOpenByTicket(db, ' incm-1 ')?.id).toBe(id);
    expect(findOpenByTicket(db, 'incm-1', id)).toBeUndefined();
    closeItem(db, id, 'A');
    expect(findClosedByTicket(db, 'incm-1')?.id).toBe(id);
  });
  it('a holiday Monday does not leave next week empty', () => {
    const db = emptyDB();
    for (let d = 5; d <= 9; d++)
      for (const [s, n] of [['S1', 'A'], ['S2', 'B'], ['S3', 'C']]) setShiftPeople(db, `2026-10-0${d}`, s, [d === 5 ? 'OFF' : n], 'x');
    generateNextWeek(db, '2026-10-07', 'Me');
    const on = (d: string) => ['S1', 'S2', 'S3'].map((s) => peopleOn(db, d, s).join()).join('|');
    expect(['2026-10-12', '2026-10-13', '2026-10-17', '2026-10-18'].map(on)).toEqual(['B|C|A', 'B|C|A', '|C|', 'B||']);
  });
});

describe('quickParse', () => {
  it('extracts INCM, CRQ, RADAR, and Jira ticket IDs', () => {
    expect(extractTicket('[Alert] High CPU | incm-20261214-00001234')).toBe('INCM-20261214-00001234');
    expect(extractTicket('Deploy CRQ000000012345 tomorrow')).toBe('CRQ000000012345');
    expect(extractTicket('[RADAR #98765] Latency spike')).toBe('RADAR #98765');
    expect(extractTicket('Jira DTH-52 follow up')).toBe('DTH-52');
    expect(extractTicket('No ticket here')).toBe('');
  });

  it('parses #new-issue?... deep-link parameters and auto-extracts ticket', () => {
    expect(parseNewIssueHash('#work-items/open')).toBeNull();
    expect(parseNewIssueHash('#new-issue?subject=%5BAlert%5D%20Disk%20full%20%7C%20INCM-20261214-00009999&raised_by=Raihan')).toEqual({
      subject: '[Alert] Disk full | INCM-20261214-00009999',
      ticket: 'INCM-20261214-00009999',
      raisedBy: 'Raihan',
    });
  });

  it('parses WhatsApp HO-EMAIL format and plain email headers', () => {
    const wa = [
      '*1. Muhammad Suhairi*  |  14/12 10:15',
      '*Subject:* [Alert] Pod OOMKilled | INCM-20261214-00004321  [protected]',
      '*Note:* Need restart check',
      '> Hi team, please check',
    ].join('\n');
    expect(parseEmailSnippet(wa)).toEqual({
      subject: '[Alert] Pod OOMKilled | INCM-20261214-00004321',
      ticket: 'INCM-20261214-00004321',
      raisedBy: 'Muhammad Suhairi',
    });

    const email = 'From: "Sari Dewi" <sari@idstar.group>\nSubject: Re: Fwd: [RCA] Timeout DB | CRQ000000099999';
    expect(parseEmailSnippet(email)).toEqual({
      subject: '[RCA] Timeout DB | CRQ000000099999',
      ticket: 'CRQ000000099999',
      raisedBy: 'Sari Dewi',
    });
  });
});
