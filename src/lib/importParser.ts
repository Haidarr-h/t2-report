// Parse the existing free-text HO message into structured items.
//
//   Reminder/Standstill/Pending :      -> bucket "standstill"
//   HO :                               -> bucket "active"
//   1. [Tag] Title | INCM-...          -> new item
//   > note                             -> note on the current item ("8/12: ..." / "07 Des | ..." dates are parsed)
//   any other header line ("TKPI ...") -> stops item parsing

import { todayWib } from './shift';
import { norm, type ParsedItem, type ParsedNote } from './ops';
import type { Bucket, Status } from './types';

const TICKET = /INCM-\d{8}-\d{8}/;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, mei: 5, may: 5, jun: 6, jul: 7,
  agu: 8, agt: 8, aug: 8, sep: 9, okt: 10, oct: 10, nov: 11, des: 12, dec: 12,
};

function mkDate(day: number, month: number): string | null {
  if (!(day >= 1 && day <= 31 && month >= 1 && month <= 12)) return null;
  const today = todayWib();
  let year = Number(today.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  let d = `${year}-${pad(month)}-${pad(day)}`;
  // A note date can't be in the future: "30/12" read in January belongs to last year.
  if (d > today) d = `${--year}-${pad(month)}-${pad(day)}`;
  return d;
}

export function parseNote(raw: string): ParsedNote {
  let m = raw.match(/^(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?\s*[:|,-]?\s*/);
  if (m) {
    const date = mkDate(Number(m[1]), Number(m[2]));
    if (date) return { date, body: raw.slice(m[0].length).trim() || raw };
  }
  m = raw.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s*[:|,-]?\s*/i);
  if (m && MONTHS[m[2].toLowerCase()]) {
    const date = mkDate(Number(m[1]), MONTHS[m[2].toLowerCase()]);
    if (date) return { date, body: raw.slice(m[0].length).trim() || raw };
  }
  return { date: null, body: raw };
}

function parseHeader(line: string) {
  let rest = line.trim();
  const tags: string[] = [];
  let m: RegExpMatchArray | null;
  while ((m = rest.match(/^\[([^\]]+)\]\s*/))) {
    tags.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  const ticket = line.match(TICKET)?.[0] ?? '';
  let title = rest
    .replace(TICKET, '')
    .replace(/Incident Ticket/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s|—–-]+|[\s|—–-]+$/g, '')
    .replace(/\s*\|\s*$/, '');
  const extraTags = tags.slice(1).map((t) => `[${t}]`).join(' ');
  if (extraTags) title = `${extraTags} ${title}`;
  return { tag: tags[0] ?? '', ticket, title: title || line.trim() };
}

export function guessStatus(notes: ParsedNote[], bucket: Bucket): Status {
  const last = (notes.at(-1)?.body ?? '').toLowerCase();
  if (/email baru|baru up|new email/.test(last)) return 'need_action';
  if (/\bwct\b|\bt3\b|jatelindo|di team|sisi .*team|team sedang|qa team/.test(last)) return 'waiting_other_team';
  if (/deploy|\bcrq\b|\bccb\b|\bmop\b/.test(last)) return 'waiting_deploy';
  if (/menunggu|tunggu|waiting|sudah\s*fu|\bfu\b|on ?check|di ?cek|lagi fixing/.test(last)) return 'waiting_app_owner';
  return bucket === 'standstill' ? 'waiting_other_team' : 'need_action';
}

export function parseHandoverText(text: string): ParsedItem[] {
  const items: ParsedItem[] = [];
  let bucket: Bucket | null = null;
  let current: ParsedItem | null = null;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const note = line.match(/^>\s?(.*)$/);
    if (note) {
      if (current && note[1].trim()) current.notes.push(parseNote(note[1].trim()));
      continue;
    }

    const numbered = line.match(/^\d+\.\s+(.+)$/);
    if (numbered && bucket) {
      const h = parseHeader(numbered[1]);
      current = {
        key: `${items.length}`,
        include: true,
        ticket_id: h.ticket,
        tag: h.tag,
        title: h.title,
        bucket,
        status: 'need_action',
        notes: [],
      };
      items.push(current);
      continue;
    }

    current = null;
    if (/^(reminder|standstill|pending)\b/i.test(line)) bucket = 'standstill';
    else if (/^HO\s*:?\s*$/i.test(line)) bucket = 'active';
    else if (!/^HO\s+shift/i.test(line)) bucket = null;
  }

  for (const it of items) {
    // Drop notes that are exact duplicates within the same item.
    const seen = new Set<string>();
    it.notes = it.notes.filter((n) => {
      const k = norm(n.body);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    it.status = guessStatus(it.notes, it.bucket);
  }
  return items;
}

/** Lines starting with 🚨 become announcements (e.g. "🚨Aware akan ada project NARU"). */
export function parseAnnouncements(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t.startsWith('🚨')) continue;
    const body = t.replace(/^🚨\s*/u, '').trim();
    if (body && !out.some((b) => norm(b) === norm(body))) out.push(body);
  }
  return out;
}
