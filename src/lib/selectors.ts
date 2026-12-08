import { hoursSince, periodKey, STALE_HOURS, todayWib, type ShiftInfo } from './shift';
import type { Announcement, DB, Item, Note, Task } from './types';

export const isOpen = (i: Item) => i.status !== 'closed';

/** No activity for more than 48h on an item that is still open (takedown items are excluded). */
export const isStale = (i: Item, now = Date.now()) =>
  isOpen(i) && i.bucket !== 'takedown' && !!i.last_activity_at && hoursSince(i.last_activity_at, now) > STALE_HOURS;

export const isDue = (i: Item, now = Date.now()) => isOpen(i) && !!i.due_date && i.due_date <= todayWib(now);

export function notesOf(db: DB, itemId: string): Note[] {
  return db.notes
    .map((n, idx) => ({ n, idx }))
    .filter(({ n }) => n.item_id === itemId)
    .sort((a, b) => a.n.created_at.localeCompare(b.n.created_at) || a.idx - b.idx)
    .map(({ n }) => n);
}

export function lastHumanNote(db: DB, itemId: string): Note | undefined {
  return notesOf(db, itemId).filter((n) => n.kind !== 'system').at(-1);
}

export function activeAnnouncements(db: DB, now = Date.now()): Announcement[] {
  const today = todayWib(now);
  return db.announcements.filter((a) => a.active === '1' && (!a.expires_at || a.expires_at >= today));
}

export function activeTasks(db: DB): Task[] {
  return db.tasks.filter((t) => t.active === '1');
}

export function taskDoneFor(db: DB, t: Task, shift: ShiftInfo) {
  const id = `${t.id}|${periodKey(t.cadence, shift)}`;
  return db.taskDone.find((d) => d.id === id);
}

export function latestHandover(db: DB) {
  return [...db.handovers].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

/** Items touched (by a timestamped note) since the given time. */
export function touchedSince(db: DB, sinceMs: number): Map<string, Note[]> {
  const m = new Map<string, Note[]>();
  for (const n of db.notes) {
    if (n.date_precision !== 'exact' || Date.parse(n.created_at) < sinceMs) continue;
    const arr = m.get(n.item_id) ?? [];
    arr.push(n);
    m.set(n.item_id, arr);
  }
  return m;
}

const STATUS_RANK: Record<string, number> = {
  need_action: 0,
  waiting_deploy: 1,
  waiting_app_owner: 2,
  waiting_other_team: 3,
  monitoring: 4,
  closed: 5,
};

/** Need-action first, then stale, then due, then oldest activity first. */
export function sortItems(items: Item[], now = Date.now()): Item[] {
  return [...items].sort(
    (a, b) =>
      STATUS_RANK[a.status] - STATUS_RANK[b.status] ||
      Number(isDue(b, now)) - Number(isDue(a, now)) ||
      Number(isStale(b, now)) - Number(isStale(a, now)) ||
      a.last_activity_at.localeCompare(b.last_activity_at),
  );
}
