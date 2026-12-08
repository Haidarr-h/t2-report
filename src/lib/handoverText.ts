// Generate the HO message in the format the team already uses (copy-paste into chat).

import { activeAnnouncements, activeTasks, isOpen, isStale, notesOf, taskDoneFor } from './selectors';
import { fmtDate, fmtShortDate, fmtWib, nextShiftNo, wibIso, type ShiftInfo } from './shift';
import { STATUS_LABEL, type DB, type Decision, type Item } from './types';

const NOTES_PER_ITEM = 2;

function itemBlock(db: DB, item: Item, n: number, now: number): string {
  const head = `${n}. ${item.tag ? `[${item.tag}] ` : ''}${item.title}${item.ticket_id ? ` | ${item.ticket_id}` : ''}`;
  const meta = [STATUS_LABEL[item.status]];
  if (item.waiting_on) meta[0] += ` (${item.waiting_on})`;
  if (item.pic) meta.push(`PIC: ${item.pic}`);
  if (item.due_date) meta.push(`Due: ${fmtShortDate(item.due_date)}${item.due_label ? ` ${item.due_label}` : ''}`);
  const lines = [head, `> Status: ${meta.join(' · ')}`];
  if (isStale(item, now)) lines.push(`> ⚠️ Belum ada FU >48 jam (last ${fmtWib(item.last_activity_at)})`);
  const notes = notesOf(db, item.id).filter((x) => x.kind !== 'system').slice(-NOTES_PER_ITEM);
  for (const x of notes) {
    const who = x.kind === 'import' ? '' : ` ${x.shift} ${x.author}`;
    lines.push(`> ${fmtWib(x.created_at, x.date_precision)}${who}: ${x.body}`);
  }
  return lines.join('\n');
}

export function buildHandoverText(
  db: DB,
  args: { author: string; shift: ShiftInfo; decisions: Record<string, Decision>; generalNote: string; now?: number },
): string {
  const now = args.now ?? Date.now();
  const { shift, decisions } = args;
  const open = db.items.filter((i) => isOpen(i) && i.bucket !== 'takedown');
  const dec = (i: Item): Decision => decisions[i.id] ?? 'carry';

  const action = open.filter((i) => dec(i) === 'action');
  const standstill = open.filter((i) => dec(i) === 'carry' && i.bucket === 'standstill');
  const active = open.filter((i) => dec(i) === 'carry' && i.bucket === 'active');
  const closed = open.filter((i) => dec(i) === 'close');
  const takedown = db.items.filter((i) => isOpen(i) && i.bucket === 'takedown').length;

  const out: string[] = [
    `HO Shift ${shift.no} ke Shift ${nextShiftNo(shift.no)} — ${fmtDate(shift.date)}`,
    `Dibuat oleh ${args.author}, ${fmtWib(wibIso(now))} WIB`,
  ];
  const section = (title: string, list: Item[]) => {
    if (!list.length) return;
    out.push('', title, ...list.map((it, idx) => itemBlock(db, it, idx + 1, now) + '\n'));
  };
  section('🔴 Perlu action shift berikutnya :', action);
  section('Reminder/Standstill/Pending :', standstill);
  section('HO :', active);
  if (closed.length) {
    out.push('', '✅ Closed di shift ini :');
    closed.forEach((it, idx) => out.push(`${idx + 1}. ${it.title}${it.ticket_id ? ` | ${it.ticket_id}` : ''}`));
  }
  if (takedown) out.push('', `Takedown (dipantau, tidak di-HO) : ${takedown} item — cek di app`);

  const tasks = activeTasks(db);
  if (tasks.length) {
    out.push('', 'Recurring tasks :');
    for (const t of tasks) {
      const d = taskDoneFor(db, t, shift);
      out.push(`${d ? '✅' : '⬜'} ${t.name}${d ? ` (${d.done_by}, ${fmtWib(d.done_at)})` : ''}`);
    }
  }

  const ann = activeAnnouncements(db, now);
  if (ann.length) {
    out.push('', 'Pengumuman :');
    ann.forEach((a) => out.push(`🚨 ${a.body}`));
  }

  if (args.generalNote.trim()) out.push('', 'Catatan :', args.generalNote.trim());
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
