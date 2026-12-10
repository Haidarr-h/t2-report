import { ackWindowStart, hoursSince, STALE_HOURS, todayWib } from './shift';
import type { DB, Deploy, Item, Note } from './types';

export type FollowUp = 'remind' | 'stale';

/**
 * Why an issue needs a follow-up now, or null.
 * - Pending with a remind date: nothing before that date. On or after it, flagged ('remind') until someone
 *   adds an update on or after that date; from then on the normal 48h rule applies again.
 * - Pending marked "no follow-up" (takedown): otherwise never flagged.
 * - Open, or other pending issues: no update for more than 48h ('stale').
 */
export function followUp(i: Item, now = Date.now()): FollowUp | null {
  if (i.status === 'closed' || !i.last_activity_at) return null;
  if (i.status === 'pending' && i.remind_at) {
    if (todayWib(now) < i.remind_at) return null;
    if (todayWib(Date.parse(i.last_activity_at)) < i.remind_at) return 'remind';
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

/** A deployment is closed once it has a result, or its execution date has passed (WIB). */
export const isDeployClosed = (d: Deploy, now = Date.now()) => !!d.outcome || (!!d.exec_date && d.exec_date < todayWib(now));
