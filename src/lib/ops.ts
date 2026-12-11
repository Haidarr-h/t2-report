// Pure mutations on a DB snapshot. Each is applied inside mutateDB (re-read → apply → write).

import { parseTable } from './csv';
import { ConflictError, mergeFields, SaveStopped } from './merge';
import { isOffDay, leaveOn, needsAck, peopleOn, weekOf } from './selectors';
import { newId } from './storage';
import { fmtDate, fmtShortDate, fmtWib, shiftAt, todayWib, wibIso } from './shift';
import { EXTRA_ID, type DB, type Deploy, type DeployOutcome, type Item, type Note, type NoteKind } from './types';

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Pass `id` so a retry after a lost connection doesn't add the entry twice. */
export function addNote(db: DB, itemId: string, n: { id?: string; author: string; body: string; kind?: NoteKind }): void {
  const now = wibIso();
  const saved = n.id ? db.notes.find((x) => x.id === n.id) : undefined;
  if (saved) {
    saved.body = n.body.trim(); // it did get saved the first time
    return;
  }
  db.notes.push({
    id: n.id ?? newId(),
    item_id: itemId,
    created_at: now,
    date_precision: 'exact',
    shift: shiftAt().code,
    author: n.author,
    kind: n.kind ?? 'note',
    body: n.body.trim(),
    edited_at: '',
    edited_by: '',
  });
  const item = db.items.find((i) => i.id === itemId);
  if (item) {
    item.updated_at = now;
    // Only written updates count as follow-up; automatic entries (edits, status changes) don't.
    if (n.kind !== 'system') item.last_activity_at = now;
  }
}

/** A written update from the issue view. Refused on a closed issue, unless it's a retry of one that did get saved. */
export function addUpdate(db: DB, itemId: string, n: { id: string; author: string; body: string }): void {
  if (!db.notes.some((x) => x.id === n.id)) refuseIfClosed(db, itemId);
  addNote(db, itemId, n);
}

/** Newest written update, or the creation time when there is none. */
function lastWritten(db: DB, item: Item): string {
  return db.notes
    .filter((n) => n.item_id === item.id && n.kind !== 'system' && n.date_precision !== 'unknown')
    .map((n) => n.created_at)
    .concat(item.created_at)
    .sort()
    .at(-1)!;
}

/**
 * Pass `id` so a retry after a lost connection doesn't add the issue twice. `author` = who is signed in.
 * Creating an issue counts as its first ack: that person just read the email.
 */
export function createItem(db: DB, input: { id?: string; subject: string; ticket_id: string; raised_by: string; author?: string }): string {
  const now = wibIso();
  const id = input.id ?? newId();
  const author = (input.author ?? input.raised_by).trim();
  const saved = db.items.find((i) => i.id === id);
  if (saved) {
    Object.assign(saved, { subject: input.subject.trim(), ticket_id: input.ticket_id.trim(), raised_by: input.raised_by.trim() });
    return id;
  }
  db.items.push({
    id,
    subject: input.subject.trim(),
    ticket_id: input.ticket_id.trim(),
    raised_by: input.raised_by.trim(),
    status: 'open',
    created_at: now,
    updated_at: now,
    last_activity_at: now,
    closed_at: '',
    closed_by: '',
    pending_reason: '',
    remind_at: '',
    remind_time: '',
    follow_up: '',
    acked_at: now,
    acked_by: author,
  });
  addNote(db, id, { author, kind: 'system', body: 'Issue created' });
  return id;
}

export type ItemDetails = Pick<Item, 'subject' | 'ticket_id' | 'raised_by'>;
export const detailsOf = ({ subject, ticket_id, raised_by }: ItemDetails): ItemDetails => ({ subject, ticket_id, raised_by });

/** Fix the subject, ticket number or "raised by". Logged on the timeline. `base` = the values when the form was opened. */
export function editItem(db: DB, id: string, patch: ItemDetails, author: string, base?: ItemDetails): void {
  const item = db.items.find((i) => i.id === id);
  if (!item) return;
  const mine = { subject: patch.subject.trim(), ticket_id: patch.ticket_id.trim(), raised_by: patch.raised_by.trim() };
  const next = base ? mergeFields(base, mine, detailsOf(item), { subject: 'Email subject', ticket_id: 'Ticket no.', raised_by: 'Raised by' }) : mine;
  const changes: string[] = [];
  if (next.subject !== item.subject) changes.push(`Subject: ${item.subject} → ${next.subject}`);
  if (next.ticket_id !== item.ticket_id) changes.push(`Ticket: ${item.ticket_id || '—'} → ${next.ticket_id || '—'}`);
  if (next.raised_by !== item.raised_by) changes.push(`Raised by: ${item.raised_by || '—'} → ${next.raised_by || '—'}`);
  if (!changes.length) return;
  Object.assign(item, next);
  addNote(db, id, { author, kind: 'system', body: changes.join('; ') });
}

export interface PendingInput {
  reason: string;
  remind_at: string;
  remind_time?: string;
  quiet?: boolean;
}
export const pendingOf = (i: Item): PendingInput => ({ reason: i.pending_reason, remind_at: i.remind_at, remind_time: i.remind_time, quiet: i.follow_up === 'none' });
/** "2026-12-14 09:00" → its date and time */
export function splitRemind(s: string): { remind_at: string; remind_time: string } {
  const [remind_at = '', remind_time = ''] = s.split(' ');
  return { remind_at, remind_time };
}

/**
 * Mark an issue as pending: it waits on someone outside T2 (app owner, infra, vendor, a deployment).
 * Also used to change the reason or remind date of an issue that is already pending.
 * `remind_at` (YYYY-MM-DD, optional) is the day it needs a follow-up again, `remind_time` (HH:mm, optional) the time.
 * `quiet` = never flag it after 48h without an update (takedown); a remind date still flags it.
 * `base` = the values when the form was opened.
 */
export function setPending(db: DB, id: string, p: PendingInput, author: string, base?: PendingInput): void {
  const item = db.items.find((i) => i.id === id);
  if (base && item) {
    if (item.status === 'closed') throw new SaveStopped(`${item.closed_by || 'Someone'} closed this issue in the meantime.`);
    const flat = (x: PendingInput) => ({ reason: x.reason.trim(), remind: `${x.remind_at} ${x.remind_time ?? ''}`.trim(), quiet: x.quiet ? 'On' : 'Off' });
    const m = mergeFields(flat(base), flat(p), flat(pendingOf(item)), { reason: 'Reason', remind: 'Remind me at', quiet: 'No follow-up' });
    p = { reason: m.reason, ...splitRemind(m.remind), quiet: m.quiet === 'On' };
  }
  const reason = p.reason.trim();
  if (!item || item.status === 'closed' || !reason) return;
  const remind = p.remind_at.trim();
  const time = remind ? (p.remind_time ?? '').trim() : '';
  const fu = p.quiet ? 'none' : '';
  if (item.status === 'pending' && item.pending_reason === reason && item.remind_at === remind && item.remind_time === time && item.follow_up === fu) return;
  const wasPending = item.status === 'pending';
  const hadRemind = !!item.remind_at;
  const verb = wasPending ? 'Pending updated' : 'Set to pending';
  item.status = 'pending';
  item.pending_reason = reason;
  item.remind_at = remind;
  item.remind_time = time;
  item.follow_up = fu;
  const extra = [remind && `remind ${fmtDate(remind)}${time && ` ${time}`}`, fu && 'no follow-up'].filter(Boolean).join(', ');
  addNote(db, id, { author, kind: 'system', body: `${verb}: ${reason}${extra ? ` · ${extra}` : ''}` });
  // With a remind date, only a written update on/after that date clears the reminder. Without one the 48h starts when it
  // becomes pending (or loses its remind date); rewording the reason later doesn't restart it.
  if (remind) item.last_activity_at = lastWritten(db, item);
  else if (!wasPending || hadRemind) item.last_activity_at = item.updated_at;
}

/** Pending → open again (the blocker is cleared and T2 is working on it). */
export function resumeItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status !== 'pending') return;
  item.status = 'open';
  item.pending_reason = '';
  item.remind_at = '';
  item.remind_time = '';
  item.follow_up = '';
  addNote(db, id, { author, kind: 'system', body: 'Back to open' });
  item.last_activity_at = lastWritten(db, item);
}

/** Close the ticket (done). Works from open or pending. */
export function closeItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status === 'closed') return;
  item.status = 'closed';
  item.closed_at = wibIso();
  item.closed_by = author;
  item.pending_reason = '';
  item.remind_at = '';
  item.remind_time = '';
  item.follow_up = '';
  addNote(db, id, { author, kind: 'system', body: 'Issue closed' });
  item.last_activity_at = item.closed_at;
}

export function reopenItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status !== 'closed') return;
  item.status = 'open';
  item.closed_at = '';
  item.closed_by = '';
  addNote(db, id, { author, kind: 'system', body: 'Issue reopened' });
  item.last_activity_at = lastWritten(db, item);
}

/** The timeline of a closed issue is a record: reopen the issue to change it. */
function refuseIfClosed(db: DB, itemId: string): void {
  if (db.items.find((i) => i.id === itemId)?.status === 'closed') throw new SaveStopped('This issue is closed. Reopen it to change its timeline.');
}

/**
 * Correct the text of a timeline entry. Keeps the original time and author and records who edited it.
 * Does not count as a follow-up, so the 48h clock is not reset. Automatic (system) entries can't be edited.
 */
export function editNote(db: DB, noteId: string, patch: { body: string; author?: string }, editor: string, base?: { body: string; author: string }): void {
  const note = db.notes.find((n) => n.id === noteId);
  if (!note && base) throw new SaveStopped('Someone deleted this entry in the meantime.');
  if (!note || note.kind === 'system' || !patch.body.trim()) return;
  refuseIfClosed(db, note.item_id);
  const mine = { body: patch.body.trim(), author: patch.author === undefined ? note.author : patch.author.trim() };
  const { body, author } = base ? mergeFields(base, mine, { body: note.body, author: note.author }, { body: 'Entry', author: 'Written by' }) : mine;
  if (body === note.body && author === note.author) return;
  note.body = body;
  note.author = author;
  note.edited_at = wibIso();
  note.edited_by = editor;
}

/**
 * Remove a timeline entry (not automatic ones). The issue's follow-up clock is recalculated from what's left,
 * so deleting a mistaken "sudah FU" doesn't keep the issue looking followed up. The timeline records who deleted it,
 * but not the text, so something pasted by mistake is really gone.
 */
export function deleteNote(db: DB, noteId: string, editor: string): void {
  const idx = db.notes.findIndex((n) => n.id === noteId);
  if (idx < 0 || db.notes[idx].kind === 'system') return;
  refuseIfClosed(db, db.notes[idx].item_id);
  const [note] = db.notes.splice(idx, 1);
  const item = db.items.find((i) => i.id === note.item_id);
  if (!item) return;
  const who = note.kind === 'import' ? 'Imported entry' : `Entry by ${note.author || 'unknown'}`;
  addNote(db, item.id, { author: editor, kind: 'system', body: `${who}, ${fmtWib(note.created_at, note.date_precision)}, deleted` });
  const dates = [lastWritten(db, item)];
  if (item.status === 'pending' && !item.remind_at)
    dates.push(
      ...db.notes.filter((n) => n.item_id === item.id && n.kind === 'system' && /^Set to pending:/.test(n.body)).map((n) => n.created_at),
    );
  item.last_activity_at = dates.sort().at(-1)!;
  item.updated_at = wibIso();
}

/** Someone already added this ticket. */
export class DuplicateError extends SaveStopped {
  constructor(public item: Item) {
    super('This ticket is already on an open issue.');
  }
}

const ticketKey = (t: string) => t.trim().toUpperCase();
/** Same ticket number, ignoring case. */
export const sameTicket = (a: string, b: string) => ticketKey(a) === ticketKey(b);

/** An open or pending issue with the same ticket number, to warn before making a duplicate. `notId` = skip this issue. */
export function findOpenByTicket(db: DB, ticket: string, notId?: string): Item | undefined {
  return ticket.trim() ? db.items.find((i) => i.status !== 'closed' && i.id !== notId && sameTicket(i.ticket_id, ticket)) : undefined;
}

/** The most recently closed issue with this ticket number, to offer reopening it. */
export function findClosedByTicket(db: DB, ticket: string): Item | undefined {
  if (!ticket.trim()) return undefined;
  return db.items.filter((i) => i.status === 'closed' && sameTicket(i.ticket_id, ticket)).sort((a, b) => b.closed_at.localeCompare(a.closed_at))[0];
}

/** Add issues and timeline entries whose id isn't in the data yet (one-time CSV import). */
export function importRows(db: DB, items: Item[], notes: Note[]): { items: number; notes: number } {
  const haveItems = new Set(db.items.map((i) => i.id));
  const haveNotes = new Set(db.notes.map((n) => n.id));
  const newItems = items.filter((i) => i.id && !haveItems.has(i.id));
  const newNotes = notes.filter((n) => n.id && !haveNotes.has(n.id));
  db.items.push(...newItems);
  db.notes.push(...newNotes);
  return { items: newItems.length, notes: newNotes.length };
}

/** "I rechecked the mailbox for this issue." Doesn't touch the timeline or the 48h follow-up clock. */
export function ackItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status !== 'open') return;
  item.acked_at = wibIso();
  item.acked_by = author;
}

/** Ack every open issue that still needs one in the current window. Returns how many were acked. */
export function ackAll(db: DB, author: string): number {
  const now = Date.now();
  const at = wibIso(now);
  let n = 0;
  for (const i of db.items) {
    if (!needsAck(i, now)) continue;
    i.acked_at = at;
    i.acked_by = author;
    n++;
  }
  return n;
}

/** Save the shared free-text "Notes" page (appended to the HO text). `base` = the text the person started from. */
export function setExtra(db: DB, body: string, author: string, base?: string): void {
  const text = body.replace(/\s+$/, '');
  let row = db.extras.find((e) => e.id === EXTRA_ID);
  const latest = row?.body ?? '';
  if (base !== undefined && latest !== base && latest !== text)
    throw new ConflictError([{ field: 'body', label: row?.updated_by ? `Notes (last saved by ${row.updated_by})` : 'Notes', mine: text, theirs: latest }]);
  if (!row) db.extras.push((row = { id: EXTRA_ID, body: '', updated_at: '', updated_by: '' }));
  if (row.body === text) return;
  row.body = text;
  row.updated_at = wibIso();
  row.updated_by = author;
}

// ---------- Support deployments ----------

export interface DeployInput {
  ref: string;
  email: string;
  notes: string;
  exec_date: string; // YYYY-MM-DD
}

export const deployFields = ({ ref, email, notes, exec_date }: DeployInput): DeployInput => ({ ref, email, notes, exec_date });

/**
 * Update a deployment, or create it when there is none with this id (null = pick one). Returns the id.
 * `base` = the values when the form was opened, for a deployment that already exists. `seenAt` = its outcome_at then.
 */
export function saveDeploy(db: DB, id: string | null, input: DeployInput, author: string, base?: DeployInput, seenAt?: string): string {
  const now = wibIso();
  let fields = { ref: input.ref.trim(), email: input.email.trim(), notes: input.notes.replace(/\s+$/, ''), exec_date: input.exec_date };
  const row = id ? db.deploys.find((d) => d.id === id) : undefined;
  if (base && (!row || (row.outcome === 'deleted' && seenAt !== undefined && row.outcome_at !== seenAt)))
    throw new SaveStopped('Someone deleted this deployment in the meantime.');
  if (base && row)
    fields = mergeFields(base, fields, deployFields(row), { ref: 'CRQ / SR number', email: 'Related email', exec_date: 'Execution date', notes: 'Additional notes' });
  if (row) {
    if (Object.entries(fields).every(([k, v]) => row[k as keyof typeof fields] === v)) return row.id;
    Object.assign(row, fields, { updated_at: now });
    return row.id;
  }
  const d: Deploy = { id: id ?? newId(), ...fields, outcome: '', outcome_note: '', outcome_at: '', outcome_by: '', created_at: now, created_by: author, updated_at: now };
  db.deploys.push(d);
  return d.id;
}

export const OUTCOME_LABEL: Record<string, string> = { success: 'Success', success_note: 'Success with note', failed: 'Failed', canceled: 'Canceled', deleted: 'Deleted' };
/** Color of the result label. */
export const outcomeClass = (outcome: string) => (outcome === 'failed' ? 's-failed' : outcome === 'canceled' || outcome === 'deleted' ? 's-closed' : 's-ok');
const outcomeText = (outcome: string, note: string) => [OUTCOME_LABEL[outcome] ?? outcome, note].filter(Boolean).join(': ');

/** Record how the deployment went. Overwrites an earlier result, but asks first if it's newer than the one seen (`seenAt` = its outcome_at). */
export function setDeployOutcome(db: DB, id: string, outcome: Exclude<DeployOutcome, '' | 'deleted'>, note: string, author: string, seenAt?: string): void {
  const d = db.deploys.find((x) => x.id === id);
  if (!d) return;
  const mine = outcomeText(outcome, note.trim());
  const theirs = outcomeText(d.outcome, d.outcome_note);
  if (seenAt !== undefined && d.outcome_at !== seenAt && mine !== theirs) throw new ConflictError([{ field: 'outcome', label: 'Result', mine, theirs }]);
  const now = wibIso();
  Object.assign(d, { outcome, outcome_note: note.trim(), outcome_at: now, outcome_by: author, updated_at: now });
}

/** Move to a new date: the result is cleared (so it's open again) and the move is added to the notes. */
export function rescheduleDeploy(db: DB, id: string, newDate: string, note: string, author: string): void {
  const d = db.deploys.find((x) => x.id === id);
  if (!d || !newDate || newDate === d.exec_date) return;
  const line = `${fmtShortDate(todayWib())} ${author}: Rescheduled ${fmtShortDate(d.exec_date)} -> ${fmtShortDate(newDate)}${note.trim() ? `, ${note.trim()}` : ''}`;
  d.notes = d.notes ? `${d.notes}\n${line}` : line;
  Object.assign(d, { exec_date: newDate, outcome: '', outcome_note: '', outcome_at: '', outcome_by: '', updated_at: wibIso() });
}

/** Off the open list and out of the HO text. It stays in the Closed tab with who deleted it and when. */
export function deleteDeploy(db: DB, id: string, author: string): void {
  const d = db.deploys.find((x) => x.id === id);
  if (!d || d.outcome === 'deleted') return;
  const now = wibIso();
  const before = outcomeText(d.outcome, d.outcome_note);
  Object.assign(d, { outcome: 'deleted', outcome_note: before && `Result before: ${before}`, outcome_at: now, outcome_by: author, updated_at: now });
}

/** Undo a delete: open again, without a result. */
export function restoreDeploy(db: DB, id: string): void {
  const d = db.deploys.find((x) => x.id === id);
  if (d?.outcome === 'deleted') Object.assign(d, { outcome: '', outcome_note: '', outcome_at: '', outcome_by: '', updated_at: wibIso() });
}

// ---------- Team schedule ----------

const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

/** Weekly rotation of the shift teams: S1 → S3 → S2 → S1. */
export const ROTATE_TO: Record<string, string> = { S1: 'S3', S3: 'S2', S2: 'S1' };

/** Replace the team of `shift` on `date`; `leave` = those of them on leave. `['OFF']` marks the shift as off that day; `[]` clears it (no data). */
export function setShiftPeople(db: DB, date: string, shift: string, names: string[], author: string, leave: string[] = []): void {
  const clean = [...new Set(names.map((n) => n.trim().replace(/\s+/g, ' ')).filter(Boolean))];
  const people = clean.filter((n) => n.toUpperCase() !== 'OFF');
  const list = people.length ? people : clean.length ? ['OFF'] : [];
  const at = wibIso();
  const before = new Map(db.schedule.filter((r) => r.date === date && r.shift === shift).map((r) => [r.id, r]));
  db.schedule = db.schedule.filter((r) => !(r.date === date && r.shift === shift));
  for (const name of list) {
    const id = `${date}|${shift}|${name}`;
    const status = leave.includes(name) && name !== 'OFF' ? 'leave' : '';
    const old = before.get(id);
    // People who didn't change keep their row, with who added them.
    db.schedule.push(old?.status === status ? old : { id, date, shift, name, status, updated_by: author, updated_at: at });
  }
}

/** One shift on one day: who is in the team, who of them is on leave, or nobody (off). */
export interface ShiftTeam {
  team: string[];
  leave: string[];
  off: boolean;
}

export const shiftTeam = (db: DB, date: string, shift: string): ShiftTeam => ({ team: peopleOn(db, date, shift), leave: leaveOn(db, date, shift), off: isOffDay(db, date, shift) });

const teamText = (t: ShiftTeam) => (t.off ? 'OFF' : t.team.map((p) => (t.leave.includes(p) ? `${p} (on leave)` : p)).join('\n'));

/**
 * Save one shift that was edited in a form. `base` = what the form started from. Changes to different people are
 * both kept; the same person (or OFF against people) is a conflict.
 */
export function saveShift(db: DB, date: string, shift: string, base: ShiftTeam, mine: ShiftTeam, author: string): void {
  const latest = shiftTeam(db, date, shift);
  const all = [...new Set([base, mine, latest].flatMap((t) => t.team))];
  const state = (t: ShiftTeam): Record<string, string> =>
    Object.fromEntries([['OFF', t.off ? 'off' : ''], ...all.map((p) => [p, t.off || !t.team.includes(p) ? '' : t.leave.includes(p) ? 'leave' : 'on'])]);
  const conflict = () => new ConflictError([{ field: 'team', label: 'This shift', mine: teamText(mine), theirs: teamText(latest) }]);
  let merged: Record<string, string>;
  try {
    merged = mergeFields(state(base), state(mine), state(latest), Object.fromEntries(['OFF', ...all].map((p) => [p, p])));
  } catch (e) {
    throw e instanceof ConflictError ? conflict() : e;
  }
  const team = all.filter((p) => merged[p]);
  if (merged.OFF && team.length) throw conflict();
  setShiftPeople(db, date, shift, merged.OFF ? ['OFF'] : team, author, team.filter((p) => merged[p] === 'leave'));
}

/**
 * Fill the week after the one containing `from` by the rotation: whoever is on S1 goes to S3, S3 to S2, S2 to S1
 * (Mon–Fri). The weekend follows the new week's teams: Saturday S2 and Sunday S1 are staffed, the other shifts are OFF.
 * A day nobody works (a holiday) isn't copied: that shift's team on its first working day is used instead.
 * Replaces what the target week had.
 * Returns the Monday of the week it filled, or null when the source week has nobody on S1–S3 (nothing to rotate).
 */
export function generateNextWeek(db: DB, from: string, author: string): string | null {
  const src = weekOf(from);
  const shifts = ['S1', 'S2', 'S3'];
  if (!src.slice(0, 5).some((d) => shifts.some((s) => peopleOn(db, d, s).length))) return null;
  const tgt = src.map((d) => addDays(d, 7));
  const team = (i: number, s: string) => [src[i], ...src.slice(0, 5)].map((d) => peopleOn(db, d, s)).find((p) => p.length) ?? [];
  const plan: [string, string, string[]][] = [];
  for (let i = 0; i < 5; i++) for (const s of shifts) plan.push([tgt[i], ROTATE_TO[s], team(i, s)]);
  const monday = (s: string) => plan.find(([d, sh]) => d === tgt[0] && sh === s)![2];
  plan.push([tgt[5], 'S2', monday('S2')], [tgt[5], 'S1', ['OFF']], [tgt[5], 'S3', ['OFF']]);
  plan.push([tgt[6], 'S1', monday('S1')], [tgt[6], 'S2', ['OFF']], [tgt[6], 'S3', ['OFF']]);
  for (const [date, shift, names] of plan) setShiftPeople(db, date, shift, names, author);
  return tgt[0];
}

/** Read a schedule CSV file's text into rows for `importSchedule` (columns date, shift, name, optional status). */
export const parseScheduleCsv = (text: string) => parseTable<{ date: string; shift: string; name: string; status: string }>(text, ['date', 'shift', 'name', 'status']);

export interface ScheduleImport {
  added: number;
  existing: number; // already in the schedule, left as they are
  updated: number; // already there, but the file marks them on leave
  ignored: number; // shifts the app doesn't track (e.g. Change Management)
  invalid: number; // bad date, unknown shift or no name
}

/**
 * Add schedule rows from a CSV (columns date, shift, name; an id column is optional). Nothing is deleted or changed:
 * rows already there are skipped, so importing the same file twice is harmless.
 */
export function importSchedule(db: DB, rows: { date?: string; shift?: string; name?: string; status?: string }[], author: string): ScheduleImport {
  const res: ScheduleImport = { added: 0, existing: 0, updated: 0, ignored: 0, invalid: 0 };
  const at = wibIso();
  for (const r of rows) {
    const date = (r.date ?? '').trim();
    const shift = (r.shift ?? '').trim().toUpperCase();
    const name = (r.name ?? '').trim().replace(/\s+/g, ' ');
    if (shift === 'CM' || shift === 'PM') res.ignored++;
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || !['S1', 'S2', 'S3', 'OFFICE'].includes(shift) || !name) res.invalid++;
    else {
      const id = `${date}|${shift}|${name.toUpperCase() === 'OFF' ? 'OFF' : name}`;
      const leave = (r.status ?? '').trim().toLowerCase() === 'leave';
      const row = db.schedule.find((x) => x.id === id);
      if (row) {
        if (leave && row.status !== 'leave') {
          row.status = 'leave';
          res.updated++;
        } else res.existing++;
      } else {
        db.schedule.push({ id, date, shift, name: name.toUpperCase() === 'OFF' ? 'OFF' : name, status: leave && name.toUpperCase() !== 'OFF' ? 'leave' : '', updated_by: author, updated_at: at });
        res.added++;
      }
    }
  }
  return res;
}

/** Take a person out of the schedule from `fromDate` (YYYY-MM-DD) on. Earlier days stay as they were. Returns how many rows went. */
export function removePerson(db: DB, name: string, fromDate: string): number {
  const before = db.schedule.length;
  db.schedule = db.schedule.filter((r) => !(r.name === name && r.date >= fromDate));
  return before - db.schedule.length;
}

/** Delete the whole schedule (e.g. before importing a fresh CSV). Returns how many rows went. */
export function clearSchedule(db: DB): number {
  const n = db.schedule.length;
  db.schedule = [];
  return n;
}
