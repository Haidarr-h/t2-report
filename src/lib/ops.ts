// Pure mutations on a DB snapshot. Each is applied inside mutateDB (re-read → apply → write).

import { newId } from './storage';
import { shiftAt, wibIso } from './shift';
import type { DB, Item, NoteKind } from './types';

export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

export function addNote(db: DB, itemId: string, n: { author: string; body: string; kind?: NoteKind }): void {
  const now = wibIso();
  db.notes.push({
    id: newId(),
    item_id: itemId,
    created_at: now,
    date_precision: 'exact',
    shift: shiftAt().code,
    author: n.author,
    kind: n.kind ?? 'note',
    body: n.body.trim(),
  });
  const item = db.items.find((i) => i.id === itemId);
  if (item) {
    item.updated_at = now;
    item.last_activity_at = now;
  }
}

export function createItem(db: DB, input: { subject: string; ticket_id: string; raised_by: string }): string {
  const now = wibIso();
  const id = newId();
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
  });
  addNote(db, id, { author: input.raised_by, kind: 'system', body: 'Issue dibuat' });
  return id;
}

/** Fix the subject or ticket number. Logged on the timeline. */
export function editItem(db: DB, id: string, patch: Pick<Item, 'subject' | 'ticket_id'>, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item) return;
  const changes: string[] = [];
  if (patch.subject.trim() !== item.subject) changes.push(`Subject: ${item.subject} → ${patch.subject.trim()}`);
  if (patch.ticket_id.trim() !== item.ticket_id) changes.push(`Ticket: ${item.ticket_id || '—'} → ${patch.ticket_id.trim() || '—'}`);
  if (!changes.length) return;
  item.subject = patch.subject.trim();
  item.ticket_id = patch.ticket_id.trim();
  addNote(db, id, { author, kind: 'system', body: changes.join('; ') });
}

export function closeItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status === 'closed') return;
  item.status = 'closed';
  item.closed_at = wibIso();
  item.closed_by = author;
  addNote(db, id, { author, kind: 'system', body: 'Issue ditutup' });
}

export function reopenItem(db: DB, id: string, author: string): void {
  const item = db.items.find((i) => i.id === id);
  if (!item || item.status === 'open') return;
  item.status = 'open';
  item.closed_at = '';
  item.closed_by = '';
  addNote(db, id, { author, kind: 'system', body: 'Issue dibuka lagi' });
}

/** An open issue with the same ticket number, to warn before creating a duplicate. */
export function findOpenByTicket(db: DB, ticket: string): Item | undefined {
  const t = ticket.trim();
  return t ? db.items.find((i) => i.status === 'open' && i.ticket_id === t) : undefined;
}
