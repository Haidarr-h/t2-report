import { hoursSince, STALE_HOURS } from './shift';
import type { DB, Item, Note } from './types';

/** Open issue with no update for more than 48h. */
export const isStale = (i: Item, now = Date.now()) =>
  i.status === 'open' && !!i.last_activity_at && hoursSince(i.last_activity_at, now) > STALE_HOURS;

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
