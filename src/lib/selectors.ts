import { ackWindowStart, hoursSince, STALE_HOURS, todayWib } from './shift';
import type { DB, Deploy, Item, Note } from './types';

export type FollowUp = 'remind' | 'stale';

/**
 * Why an issue needs a follow-up now, or null.
 * - Pending with a remind date (and optional time): nothing before that moment. From then on, flagged ('remind')
 *   until someone adds an update; after that the normal 48h rule applies again.
 * - Pending marked "no follow-up" (takedown): otherwise never flagged.
 * - Open, or other pending issues: no update for more than 48h ('stale').
 */
export function followUp(i: Item, now = Date.now()): FollowUp | null {
  if (i.status === 'closed' || !i.last_activity_at) return null;
  if (i.status === 'pending' && i.remind_at) {
    const due = Date.parse(`${i.remind_at}T${(i.remind_time || '00:00').padStart(5, '0')}:00+07:00`);
    if (now < due) return null;
    if (Date.parse(i.last_activity_at) < due) return 'remind';
  }
  if (i.status === 'pending' && i.follow_up === 'none') return null;
  return hoursSince(i.last_activity_at, now) > STALE_HOURS ? 'stale' : null;
}

/** Needs a follow-up (remind date reached, or no update for more than 48h). */
export const isStale = (i: Item, now = Date.now()) => followUp(i, now) !== null;

/** Open issue whose mailbox hasn't been rechecked (Ack) since the current ack window opened. Pending and closed never need one. */
export const needsAck = (i: Item, now = Date.now()) =>
  i.status === 'open' && (!i.acked_at || Date.parse(i.acked_at) < ackWindowStart(now));

/** Timeline, oldest first (insertion order breaks ties). */
export function notesOf(db: DB, itemId: string): Note[] {
  return db.notes
    .map((n, idx) => ({ n, idx }))
    .filter(({ n }) => n.item_id === itemId)
    .sort((a, b) => a.n.created_at.localeCompare(b.n.created_at) || a.idx - b.idx)
    .map(({ n }) => n);
}

export function lastUpdate(db: DB, itemId: string): Note | undefined {
  return notesOf(db, itemId).filter((n) => n.kind !== 'system').at(-1);
}

/** Newest written update of each issue that contains `needle` (lower case), by issue id. */
export function searchNotes(db: DB, needle: string): Map<string, Note> {
  const found = new Map<string, Note>();
  for (const n of db.notes) {
    if (n.kind === 'system' || !n.body.toLowerCase().includes(needle)) continue;
    const best = found.get(n.item_id);
    if (!best || n.created_at >= best.created_at) found.set(n.item_id, n);
  }
  return found;
}

/** The part of `text` around the first `needle` (lower case), as [before, match, after]. null = not in it. */
export function snippet(text: string, needle: string, around = 40): [string, string, string] | null {
  const at = text.toLowerCase().indexOf(needle);
  if (!needle || at < 0) return null;
  const end = at + needle.length;
  const from = at > around ? at - around : 0;
  return [(from ? '…' : '') + text.slice(from, at), text.slice(at, end), text.slice(end)];
}

/** A deployment is closed only once it has a result. */
export const isDeployClosed = (d: Deploy) => !!d.outcome;

/** Its execution date has passed (WIB) but nobody recorded how it went. */
export const needsResult = (d: Deploy, now = Date.now()) => !d.outcome && !!d.exec_date && d.exec_date < todayWib(now);

export type Period = 'all' | 'this-month' | 'last-month';

/** Closed in that calendar month (WIB). */
export function closedIn(i: Item, period: Period, now = Date.now()): boolean {
  if (i.status !== 'closed') return false;
  if (period === 'all') return true;
  const thisMonth = todayWib(now).slice(0, 7);
  const dayBefore = Date.parse(thisMonth + '-01T00:00:00+07:00') - 1;
  return i.closed_at.startsWith(period === 'this-month' ? thisMonth : todayWib(dayBefore).slice(0, 7));
}
