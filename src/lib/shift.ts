// All time logic is WIB (UTC+7, no DST).
// Shift 1: 07:00–15:00, Shift 2: 15:00–23:00, Shift 3: 23:00–07:00.
// A shift's "date" is the calendar date it starts on (S3 starting 23:00 on 07/12 is dated 07/12).

const H = 3_600_000;
const OFF = 7 * H;
export const STALE_HOURS = 48;

export type ShiftNo = 1 | 2 | 3;

export interface ShiftInfo {
  no: ShiftNo;
  code: string; // "S1"
  date: string; // YYYY-MM-DD (WIB)
  startMs: number;
  endMs: number;
}

export function shiftAt(ms = Date.now()): ShiftInfo {
  const w = ms + OFF;
  const dayStart = Math.floor(w / (24 * H)) * 24 * H;
  const h = Math.floor((w - dayStart) / H);
  let no: ShiftNo;
  let startW: number;
  if (h >= 7 && h < 15) [no, startW] = [1, dayStart + 7 * H];
  else if (h >= 15 && h < 23) [no, startW] = [2, dayStart + 15 * H];
  else if (h >= 23) [no, startW] = [3, dayStart + 23 * H];
  else [no, startW] = [3, dayStart - H];
  return {
    no,
    code: `S${no}`,
    date: new Date(startW).toISOString().slice(0, 10),
    startMs: startW - OFF,
    endMs: startW - OFF + 8 * H,
  };
}

/** The most recent time shift `no` started, up to `ms` (may be the current shift). */
export function latestShift(no: ShiftNo, ms = Date.now()): ShiftInfo {
  let s = shiftAt(ms);
  while (s.no !== no) s = shiftAt(s.startMs - 1);
  return s;
}

/** The shift that is handing over: the running one, or for its first 30 minutes the one that just ended. */
export const handoverShift = (ms = Date.now()): ShiftInfo => shiftAt(ms - H / 2);

/** Ack windows open 1h before each shift ends: 06:00, 14:00 and 22:00 WIB. Returns the latest start at or before `ms`. */
export function ackWindowStart(ms = Date.now()): number {
  const w = ms + OFF;
  const dayStart = Math.floor(w / (24 * H)) * 24 * H;
  const h = (w - dayStart) / H;
  const startH = [22, 14, 6].find((x) => h >= x);
  return (startH === undefined ? dayStart - 2 * H : dayStart + startH * H) - OFF;
}

export const nextShiftNo = (n: ShiftNo): ShiftNo => (n === 3 ? 1 : ((n + 1) as ShiftNo));

/** ISO 8601 with +07:00, e.g. 2026-12-08T07:15:00+07:00 */
export function wibIso(ms = Date.now()): string {
  return new Date(ms + OFF).toISOString().slice(0, 19) + '+07:00';
}

export function todayWib(ms = Date.now()): string {
  return new Date(ms + OFF).toISOString().slice(0, 10);
}

function parts(iso: string) {
  const s = new Date(Date.parse(iso) + OFF).toISOString();
  return { y: s.slice(0, 4), m: s.slice(5, 7), d: s.slice(8, 10), hm: s.slice(11, 16) };
}

/** DD/MM HH:mm, or DD/MM when only the day is known. */
export function fmtWib(iso: string, precision: string = 'exact'): string {
  if (!iso) return '';
  const p = parts(iso);
  if (precision === 'day') return `${p.d}/${p.m}`;
  if (precision === 'unknown') return `~${p.d}/${p.m}`;
  return `${p.d}/${p.m} ${p.hm}`;
}

export function fmtDate(dateStr: string): string {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  return `${d}/${m}/${y}`;
}

export function fmtShortDate(dateStr: string): string {
  if (!dateStr) return '';
  const [, m, d] = dateStr.split('-');
  return `${d}/${m}`;
}

/** "10/12", or "10/12 14:00" when the reminder has a time. */
export const fmtRemind = (date: string, time: string): string => [fmtShortDate(date), time].filter(Boolean).join(' ');

export function fmtShiftRange(s: ShiftInfo): string {
  return `${parts(wibIso(s.startMs)).hm}–${parts(wibIso(s.endMs)).hm}`;
}

export function ago(iso: string, now = Date.now()): string {
  if (!iso) return '';
  const diff = now - Date.parse(iso);
  if (diff < 60_000) return 'just now';
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function hoursSince(iso: string, now = Date.now()): number {
  return (now - Date.parse(iso)) / H;
}

export function isoWeek(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = Date.UTC(d.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((d.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export function periodKey(cadence: string, s: ShiftInfo): string {
  if (cadence === 'weekly') return isoWeek(s.date);
  if (cadence === 'daily') return s.date;
  return `${s.date}-${s.code}`;
}
