// Pure mutations on a DB snapshot. Each is applied inside mutateDB (re-read → apply → write).

import { newId } from './storage';
import { periodKey, shiftAt, wibIso, type ShiftInfo } from './shift';
import {
  BUCKET_LABEL,
  STATUS_LABEL,
  type Announcement,
  type Bucket,
  type DB,
  type Decision,
  type Handover,
  type Item,
  type Note,
  type NoteKind,
  type Status,
  type Task,
} from './types';

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

export function addNote(
  db: DB,
  itemId: string,
  n: { author: string; body: string; kind?: NoteKind; at?: string; precision?: Note['date_precision'] },
): void {
  const now = wibIso();
  const at = n.at ?? now;
  db.notes.push({
    id: newId(),
    item_id: itemId,
    created_at: at,
    date_precision: n.precision ?? 'exact',
    shift: shiftAt(Date.parse(at)).code,
    author: n.author,
    kind: n.kind ?? 'note',
    body: n.body.trim(),
  });
  const item = db.items.find((i) => i.id === itemId);
  if (item) {
    item.updated_at = now;
    if (n.precision !== 'unknown' && at > item.last_activity_at) item.last_activity_at = at;
  }
}

export type ItemInput = Partial<Omit<Item, 'id' | 'created_at' | 'updated_at' | 'last_activity_at'>> & {
  title: string;
};

export function createItem(db: DB, input: ItemInput, author: string, firstNote?: string): string {
  const now = wibIso();
  const id = newId();
  db.items.push({
    ticket_id: '',
    tag: '',
    service: '',
    status: 'need_action',
    bucket: 'active',
    waiting_on: '',
    pic: '',
    email_subject: '',
    due_date: '',
    due_label: '',
    closed_at: '',
    ...input,
    id,
    title: input.title.trim(),
    created_by: author,
    created_at: now,
    updated_at: now,
    last_activity_at: now,
  });
  addNote(db, id, { author, kind: 'system', body: 'Item dibuat' });
  if (firstNote?.trim()) addNote(db, id, { author, body: firstNote });
  return id;
}

const LOGGED: Partial<Record<keyof Item, string>> = {
  status: 'Status',
  bucket: 'Section',
  waiting_on: 'Waiting on',
  pic: 'PIC',
  due_date: 'Due',
  due_label: 'Due note',
  ticket_id: 'Ticket',
  title: 'Title',
};

function label(field: keyof Item, v: string): string {
  if (!v) return '—';
  if (field === 'status') return STATUS_LABEL[v as Status] ?? v;
  if (field === 'bucket') return BUCKET_LABEL[v as Bucket] ?? v;
  return v;
}

export function updateItem(db: DB, id: string, patch: Partial<Item>, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item) return;
  const changes: string[] = [];
  for (const [k, v] of Object.entries(patch) as [keyof Item, string][]) {
    if (item[k] === v) continue;
    if (LOGGED[k]) changes.push(`${LOGGED[k]}: ${label(k, item[k])} → ${label(k, v)}`);
    (item as unknown as Record<string, string>)[k] = v;
  }
  if (!changes.length && !Object.keys(patch).length) return;
  if (patch.status) item.closed_at = patch.status === 'closed' ? (item.closed_at || wibIso()) : '';
  item.updated_at = wibIso();
  if (changes.length) addNote(db, id, { author, kind: 'system', body: changes.join('; ') });
}

// ---- Import ----

export interface ParsedNote {
  body: string;
  date: string | null; // YYYY-MM-DD when the note started with a date
}

export interface ParsedItem {
  key: string;
  include: boolean;
  ticket_id: string;
  tag: string;
  title: string;
  bucket: Bucket;
  status: Status;
  notes: ParsedNote[];
  matchId?: string;
}

export function findOpenMatch(db: DB, ticket: string, title: string): Item | undefined {
  const open = db.items.filter((i) => i.status !== 'closed');
  if (ticket) {
    const byTicket = open.find((i) => i.ticket_id === ticket);
    if (byTicket) return byTicket;
  }
  const t = norm(title);
  return t ? open.find((i) => norm(i.title) === t) : undefined;
}

export function importItems(db: DB, parsed: ParsedItem[], author: string): { created: number; updated: number; notes: number } {
  const res = { created: 0, updated: 0, notes: 0 };
  for (const p of parsed.filter((x) => x.include)) {
    let item = findOpenMatch(db, p.ticket_id, p.title);
    if (!item) {
      const id = createItem(db, { title: p.title, ticket_id: p.ticket_id, tag: p.tag, bucket: p.bucket, status: p.status }, author);
      item = db.items.find((i) => i.id === id)!;
      item.last_activity_at = ''; // recomputed from dated notes below
      res.created++;
    } else res.updated++;

    const existing = new Set(db.notes.filter((n) => n.item_id === item!.id).map((n) => norm(n.body)));
    // Undated notes inherit the date of the nearest earlier dated note so timeline order is kept.
    const firstDated = p.notes.find((n) => n.date)?.date ?? null;
    let carry = firstDated;
    for (const n of p.notes) {
      if (n.date) carry = n.date;
      if (existing.has(norm(n.body))) continue;
      existing.add(norm(n.body));
      const dated = !!n.date;
      addNote(db, item.id, {
        author,
        kind: 'import',
        body: n.body,
        at: carry ? `${carry}T00:00:00+07:00` : wibIso(),
        precision: dated ? 'day' : 'unknown',
      });
      res.notes++;
    }
    if (!item.last_activity_at) item.last_activity_at = wibIso();
  }
  return res;
}

// ---- Handover ----

export function submitHandover(
  db: DB,
  args: { author: string; shift: ShiftInfo; decisions: Record<string, Decision>; generalNote: string; text: string },
): Handover {
  for (const [id, d] of Object.entries(args.decisions)) {
    const item = db.items.find((i) => i.id === id);
    if (!item || item.status === 'closed') continue;
    if (d === 'close') updateItem(db, id, { status: 'closed' }, args.author);
    if (d === 'action' && item.status !== 'need_action') updateItem(db, id, { status: 'need_action' }, args.author);
  }
  const h: Handover = {
    id: newId(),
    created_at: wibIso(),
    shift_no: String(args.shift.no),
    shift_date: args.shift.date,
    author: args.author,
    decisions: JSON.stringify(args.decisions),
    general_note: args.generalNote,
    text: args.text,
    acked_by: '',
    acked_at: '',
  };
  db.handovers.push(h);
  return h;
}

export function ackHandover(db: DB, id: string, author: string): void {
  const h = db.handovers.find((x) => x.id === id);
  if (h && !h.acked_by) {
    h.acked_by = author;
    h.acked_at = wibIso();
  }
}

// ---- Recurring tasks ----

export function toggleTask(db: DB, task: Task, shift: ShiftInfo, author: string): void {
  const period = periodKey(task.cadence, shift);
  const id = `${task.id}|${period}`;
  const idx = db.taskDone.findIndex((d) => d.id === id);
  if (idx >= 0) db.taskDone.splice(idx, 1);
  else db.taskDone.push({ id, task_id: task.id, period, done_by: author, done_at: wibIso() });
}

export function addTask(db: DB, t: Omit<Task, 'id' | 'active'>): void {
  db.tasks.push({ ...t, id: newId(), active: '1' });
}

export function setTaskActive(db: DB, id: string, active: boolean): void {
  const t = db.tasks.find((x) => x.id === id);
  if (t) t.active = active ? '1' : '0';
}

// ---- Announcements ----

export function addAnnouncement(db: DB, a: Pick<Announcement, 'body' | 'expires_at' | 'author'>): void {
  db.announcements.push({ ...a, id: newId(), created_at: wibIso(), active: '1' });
}

/** Add announcements that are not already active (matched loosely by text). Returns how many were added. */
export function importAnnouncements(db: DB, bodies: string[], author: string): number {
  let n = 0;
  for (const body of bodies) {
    if (db.announcements.some((a) => a.active === '1' && norm(a.body) === norm(body))) continue;
    addAnnouncement(db, { body, expires_at: '', author });
    n++;
  }
  return n;
}

export function archiveAnnouncement(db: DB, id: string): void {
  const a = db.announcements.find((x) => x.id === id);
  if (a) a.active = '0';
}
