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

/** Nobody recorded how it went, and the shift 3 that executes it is over (07:00 WIB the next day). */
export const needsResult = (d: Deploy, now = Date.now()) => !d.outcome && !!d.exec_date && d.exec_date < todayWib(now - 7 * 3_600_000);

export type Period = 'all' | 'this-month' | 'last-month';

/** Closed in that calendar month (WIB). */
export function closedIn(i: Item, period: Period, now = Date.now()): boolean {
  if (i.status !== 'closed') return false;
  if (period === 'all') return true;
  const thisMonth = todayWib(now).slice(0, 7);
  const dayBefore = Date.parse(thisMonth + '-01T00:00:00+07:00') - 1;
  return i.closed_at.startsWith(period === 'this-month' ? thisMonth : todayWib(dayBefore).slice(0, 7));
}

// ---------- Team schedule ----------

export const ROTA_SHIFTS: { code: string; label: string; hours: string }[] = [
  { code: 'OFFICE', label: 'Office', hours: '09:00–18:00' },
  { code: 'S1', label: 'Shift 1', hours: '07:00–15:00' },
  { code: 'S2', label: 'Shift 2', hours: '15:00–23:00' },
  { code: 'S3', label: 'Shift 3', hours: '23:00–07:00' },
];

/** Names working `shift` on `date` (sorted). "OFF" markers are not people. */
export function peopleOn(db: DB, date: string, shift: string): string[] {
  const names = db.schedule.filter((r) => r.date === date && r.shift === shift && r.name.toUpperCase() !== 'OFF').map((r) => r.name);
  return [...new Set(names)] // two people can add the same name at the same moment
    .sort((a, b) => a.localeCompare(b));
}

/** Of those on the shift's team that day, who is on leave. */
export const leaveOn = (db: DB, date: string, shift: string): string[] =>
  db.schedule.filter((r) => r.date === date && r.shift === shift && r.status === 'leave').map((r) => r.name);

/** Who actually works the shift: the team minus people on leave. */
export const workingOn = (db: DB, date: string, shift: string): string[] => {
  const off = new Set(leaveOn(db, date, shift));
  return peopleOn(db, date, shift).filter((n) => !off.has(n));
};

/** True when the sheet explicitly marks that shift as OFF that day (as opposed to simply having no data). */
export const isOffDay = (db: DB, date: string, shift: string) => db.schedule.some((r) => r.date === date && r.shift === shift && r.name.toUpperCase() === 'OFF');

/** The 7 dates (YYYY-MM-DD) of the Monday-based week containing `date`. */
export function weekOf(date: string): string[] {
  const d = new Date(date + 'T00:00:00Z');
  const back = (d.getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, k) => new Date(d.getTime() + (k - back) * 86_400_000).toISOString().slice(0, 10));
}

/**
 * Same person? Case and punctuation are ignored, and a shorter name matches a longer one when all its words are in it
 * and it has at least two ("Muhammad Saputra" = "Muhammad Irsyad Rafi Saputra").
 */
export function sameName(a: string, b: string): boolean {
  const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const [x, y] = [words(a), words(b)].sort((p, q) => p.length - q.length);
  return x.length > 0 && (x.join('') === y.join('') || (x.length >= 2 && x.every((w) => y.includes(w))));
}

/** Everyone who appears in the schedule (for the picker), sorted. */
export const rosterNames = (db: DB): string[] =>
  [...new Set(db.schedule.map((r) => r.name).filter((n) => n.toUpperCase() !== 'OFF'))].sort((a, b) => a.localeCompare(b));

/**
 * Shorten a name until `fits` says it is short enough: the last words become initials, from the end
 * ("Muhammad Faishal Khalfani" → "Muhammad Faishal K." → "Muhammad F. K."). The first word always stays whole.
 * `fits` is a character limit or a function (e.g. one that measures the real column width).
 */
export function shortName(name: string, fits: number | ((s: string) => boolean) = 20): string {
  const ok = typeof fits === 'number' ? (s: string) => s.length <= fits : fits;
  const words = name.trim().split(/\s+/);
  for (let cut = words.length - 1; cut >= 1 && !ok(words.join(' ')); cut--) {
    const w = words[cut];
    words[cut] = /^[A-Za-z]/.test(w) ? w[0].toUpperCase() + '.' : w;
  }
  return words.join(' ');
}
