// Shift handover export: the HO text (old copy-paste format) and the rows for the Excel file.
// Pure functions so they can be unit-tested; the download itself lives in components/ExportDialog.tsx.

import { isDeployClosed, needsResult, notesOf } from './selectors';
import { fmtDate, fmtRemind, fmtShortDate, fmtWib, handoverShift, latestShift, nextShiftNo, todayWib, type ShiftNo } from './shift';
import { EXTRA_ID, type DB, type Item, type Note } from './types';

const byCreated = (a: Item, b: Item) => a.created_at.localeCompare(b.created_at);

/** Subject, plus the ticket number when the subject doesn't already contain it. */
export function titleOf(i: Item): string {
  return i.ticket_id && !i.subject.includes(i.ticket_id) ? `${i.subject} | ${i.ticket_id}` : i.subject;
}

/** "08/12 16:30 Raihan: body" (no time for imported notes without one). `withAuthor` false gives "08/12 16:30: body". */
export function noteLine(n: Note, withAuthor = true): string {
  const when = n.date_precision === 'unknown' ? '' : fmtWib(n.created_at, n.date_precision);
  const who = !withAuthor || n.kind === 'import' || !n.author ? '' : n.author;
  const head = [when, who].filter(Boolean).join(' ');
  return head ? `${head}: ${n.body}` : n.body;
}

/** Updates written by people (not automatic "Issue created" / status entries). */
const updatesOf = (db: DB, id: string) => notesOf(db, id).filter((n) => n.kind !== 'system');

/** Automatic entries that change what the next shift has to do. */
const STATUS_CHANGE = /^(Set to pending|Pending updated|Back to open|Issue reopened)/;

/** '[NEW] ' or '[UPDATED] ' for an issue raised or updated at or after `since`, else ''. */
export function changeMark(db: DB, i: Item, since: number): string {
  const after = (iso: string) => Date.parse(iso) >= since;
  if (after(i.created_at)) return '[NEW] ';
  const changed = db.notes.some(
    (n) => n.item_id === i.id && n.date_precision === 'exact' && after(n.created_at) && (n.kind !== 'system' || STATUS_CHANGE.test(n.body)),
  );
  return changed ? '[UPDATED] ' : '';
}

function textBlock(db: DB, items: Item[], perItem: number, pending: boolean, since: number): string[] {
  return items.map((i, idx) => {
    const lines = [`${idx + 1}. ${changeMark(db, i, since)}${titleOf(i)}`];
    if (pending) lines.push(`> Pending: ${i.pending_reason}${i.remind_at ? ` (remind ${fmtRemind(i.remind_at, i.remind_time)})` : ''}`);
    const updates = updatesOf(db, i.id);
    for (const n of perItem > 0 ? updates.slice(-perItem) : updates) {
      // Continuation lines of a multi-line update stay indented under their "> " line.
      lines.push('> ' + noteLine(n, false).trim().replace(/\n+/g, '\n  '));
    }
    return lines.join('\n');
  });
}

/**
 * The handover message in the team's old text format.
 * `perItem` = how many of the latest updates to show per issue (0 = all).
 * `from` = the outgoing shift; left out, it's the one handing over at `now` (`handoverShift`).
 * `mark` = put [NEW] / [UPDATED] before what changed since that shift started.
 */
export function hoText(db: DB, now = Date.now(), perItem = 3, from?: ShiftNo, mark = false): string {
  const s = from ? latestShift(from, now) : handoverShift(now);
  const since = mark ? s.startMs : Infinity;
  const pending = db.items.filter((i) => i.status === 'pending').sort(byCreated);
  const open = db.items.filter((i) => i.status === 'open').sort(byCreated);
  const out = [`HO Shift ${s.no} ke Shift ${nextShiftNo(s.no)} (${fmtDate(s.date)}) :`, ''];
  out.push('Pending :', '');
  out.push(...(pending.length ? textBlock(db, pending, perItem, true, since).flatMap((b) => [b, '']) : ['-', '']));
  out.push('HO :', '');
  out.push(...(open.length ? textBlock(db, open, perItem, false, since).flatMap((b) => [b, '']) : ['-', '']));
  const closed = db.items
    .filter((i) => i.status === 'closed' && Date.parse(i.closed_at) >= s.startMs && Date.parse(i.closed_at) < s.endMs)
    .sort((a, b) => a.closed_at.localeCompare(b.closed_at));
  if (closed.length) out.push('Closed this shift :', '', ...closed.map((i, k) => `${k + 1}. ${titleOf(i)}`), '');
  const deploys = db.deploys.filter((d) => !isDeployClosed(d)).sort((a, b) => a.exec_date.localeCompare(b.exec_date) || a.created_at.localeCompare(b.created_at));
  if (deploys.length) {
    out.push('Support Deployment :', '');
    deploys.forEach((d, k) => {
      const changed = Date.parse(d.created_at) >= since ? '[NEW] ' : Date.parse(d.updated_at) >= since ? '[UPDATED] ' : '';
      const lines = [`${k + 1}. ${changed}${d.ref || '(no CRQ/SR)'} => ${fmtShortDate(d.exec_date)}${needsResult(d, now) ? ' (needs result)' : ''}`];
      if (d.email) lines.push(`Title: ${d.email}`);
      for (const l of d.notes.split('\n').filter((x) => x.trim())) lines.push(`> ${l.trim()}`);
      out.push(lines.join('\n'), '');
    });
  }
  const extra = db.extras.find((e) => e.id === EXTRA_ID)?.body.trim();
  if (extra) out.push(extra);
  return out.join('\n').trimEnd() + '\n';
}

// ---------- Excel ----------

export interface XlsxSheet {
  name: string;
  /** Column widths in characters, one per column. */
  widths: number[];
  header: string[];
  rows: string[][];
}

const day = (iso: string) => (iso ? fmtWib(iso) : '');

/**
 * Sheets for the Excel export: HO (open), Pending, Closed (closed on or after `closedSince`, YYYY-MM-DD)
 * and Timeline (every entry of the exported issues). Each issue's updates are also joined into one cell.
 */
export function xlsxSheets(db: DB, closedSince: string): XlsxSheet[] {
  const open = db.items.filter((i) => i.status === 'open').sort(byCreated);
  const pending = db.items.filter((i) => i.status === 'pending').sort(byCreated);
  const closed = db.items
    .filter((i) => i.status === 'closed' && (!closedSince || todayWib(Date.parse(i.closed_at || i.updated_at)) >= closedSince))
    .sort(byCreated);

  const log = (i: Item) => updatesOf(db, i.id).map((n) => noteLine(n)).join('\n');
  const base = ['No', 'Ticket', 'Subject', 'Raised by', 'Created', 'Last update'];
  const baseRow = (i: Item, idx: number) => [String(idx + 1), i.ticket_id, i.subject, i.raised_by, day(i.created_at), day(i.last_activity_at)];
  const baseW = [5, 26, 60, 18, 13, 13];

  const exported = [...open, ...pending, ...closed];
  const statusOf = (i: Item) => (i.status === 'open' ? 'Open' : i.status === 'pending' ? 'Pending' : 'Closed');
  const timeline = exported
    .flatMap((i) => notesOf(db, i.id).map((n) => ({ i, n })))
    .sort((a, b) => a.n.created_at.localeCompare(b.n.created_at));

  return [
    { name: 'HO', widths: [...baseW, 80], header: [...base, 'Updates'], rows: open.map((i, k) => [...baseRow(i, k), log(i)]) },
    {
      name: 'Pending',
      widths: [...baseW, 36, 13, 80],
      header: [...base, 'Pending reason', 'Remind at', 'Updates'],
      rows: pending.map((i, k) => [...baseRow(i, k), i.pending_reason, [fmtDate(i.remind_at), i.remind_time].filter(Boolean).join(' '), log(i)]),
    },
    {
      name: 'Closed',
      widths: [...baseW, 13, 18, 80],
      header: [...base, 'Closed at', 'Closed by', 'Updates'],
      rows: closed.map((i, k) => [...baseRow(i, k), day(i.closed_at), i.closed_by, log(i)]),
    },
    {
      name: 'Timeline',
      widths: [13, 6, 18, 26, 50, 10, 80],
      header: ['Time', 'Shift', 'Author', 'Ticket', 'Subject', 'Status', 'Update'],
      rows: timeline.map(({ i, n }) => [fmtWib(n.created_at, n.date_precision), n.shift, n.author, i.ticket_id, i.subject, statusOf(i), n.body]),
    },
  ];
}
