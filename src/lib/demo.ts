// Made-up data for local demo mode (Google not configured). It can never reach the Google Sheet:
// the "Load sample data" button only exists when the app saves to this browser.

import { addNote, createItem, setPending } from './ops';
import { shiftAt, todayWib, wibIso } from './shift';
import { emptyDB } from './storage';
import { EXTRA_ID, type DB, type Deploy, type Item } from './types';

const H = 3_600_000;

export function demoData(me: string, now = Date.now()): DB {
  const db = emptyDB();
  const ago = (hours: number) => wibIso(now - hours * H);
  const day = (offset: number) => todayWib(now + offset * 24 * H);
  let n = 0;

  /** Move the newest timeline entry back in time. */
  const backdate = (hours: number) => Object.assign(db.notes.at(-1)!, { created_at: ago(hours), shift: shiftAt(now - hours * H).code });

  /** An issue created `created` hours ago, with written updates given as [hours ago, author, text]. */
  const issue = (subject: string, raisedBy: string, created: number, updates: [number, string, string][] = []): Item => {
    const ticket = `INCM-${day(0).replace(/-/g, '')}-${String(++n).padStart(8, '0')}`;
    const id = createItem(db, { subject, ticket_id: ticket, raised_by: raisedBy });
    const item = db.items.at(-1)!;
    backdate(created);
    db.items.at(-1)!.acked_at = ago(created); // creating it was its first ack
    item.created_at = item.updated_at = item.last_activity_at = ago(created);
    for (const [hours, author, body] of updates) {
      addNote(db, id, { author, body });
      backdate(hours);
      item.updated_at = item.last_activity_at = ago(hours);
    }
    return item;
  };

  const pending = (item: Item, hours: number, p: { reason: string; remind_at: string; remind_time?: string; quiet?: boolean }) => {
    const lastUpdate = item.last_activity_at;
    setPending(db, item.id, p, 'Budi');
    backdate(hours);
    item.updated_at = ago(hours);
    item.last_activity_at = p.remind_at ? lastUpdate : ago(hours);
  };

  const close = (item: Item, at: string) =>
    Object.assign(item, { status: 'closed', closed_at: at, closed_by: 'Sari', updated_at: at, last_activity_at: at });

  issue('[Alert] SAMPLE: fresh issue, not flagged', me, 5, [[2, 'Andi', 'Disk sudah 82%, sedang dibersihkan.']]);
  issue('[Error] SAMPLE: edit my subject, I must stay flagged (48h)', 'Andi', 100, [[72, 'Budi', 'Sudah FU ke app owner via email, menunggu balasan.']]);
  issue('[Investigation] SAMPLE: never updated since it was raised', 'Sari', 60);
  const acked = issue('[Confirmation] SAMPLE: already acked this window', me, 8, [[3, me, 'App owner confirmed the renewal.']]);
  acked.acked_at = ago(0);
  acked.acked_by = me;

  const p1 = issue('[Recommendation] SAMPLE: pending, reminder is today', 'Budi', 120, [[96, 'Budi', 'Menunggu jadwal deployment.']]);
  pending(p1, 90, { reason: 'Waiting deployment', remind_at: day(0) });
  const p2 = issue('[Action Required] SAMPLE: pending, reminder in 3 days', 'Andi', 120, [[90, 'Andi', 'Vendor butuh waktu.']]);
  pending(p2, 80, { reason: 'Waiting vendor', remind_at: day(3) });
  const soon = wibIso(now + 2 * 60_000);
  const p3 = issue('[Alert] SAMPLE: pending, reminder 2 minutes after loading', 'Budi', 50, [[26, 'Budi', 'Deployment sebentar lagi.']]);
  pending(p3, 25, { reason: 'Check the deployment', remind_at: soon.slice(0, 10), remind_time: soon.slice(11, 16) });
  pending(issue('[Finding(s)] SAMPLE: pending, no follow-up (takedown)', 'Sari', 200), 190, { reason: 'Takedown', remind_at: '', quiet: true });
  pending(issue('[RCA] SAMPLE: pending, more than 48h', 'Andi', 110), 70, { reason: 'Waiting app owner reply', remind_at: '' });

  const thisMonth = Date.parse(day(0).slice(0, 8) + '01T12:00:00+07:00');
  close(issue('[Alert] SAMPLE: closed this month', me, 30), ago(1));
  close(issue('[Error] SAMPLE: closed last month', 'Budi', 24 * 60), wibIso(thisMonth - 10 * 24 * H));
  close(issue('[Error] SAMPLE: closed long ago', 'Sari', 24 * 120), ago(24 * 100));

  const deploy = (k: number, email: string, exec: number, rest: Partial<Deploy> = {}) =>
    db.deploys.push({
      id: `demo-deploy-${k}`,
      ref: `CRQ00000000000${k}`,
      email,
      notes: 'Siapkan rollback plan.',
      exec_date: day(exec),
      outcome: '',
      outcome_note: '',
      outcome_at: '',
      outcome_by: '',
      created_at: ago(72),
      created_by: 'Andi',
      updated_at: ago(72),
      ...rest,
    });
  deploy(1, 'SAMPLE: date passed, no result yet', -2);
  deploy(2, 'SAMPLE: deployment tonight', 0);
  deploy(3, 'SAMPLE: deployment in 3 days', 3);
  deploy(4, 'SAMPLE: finished deployment', -3, { outcome: 'success', outcome_at: ago(60), outcome_by: 'Sari' });

  db.extras.push({ id: EXTRA_ID, body: 'Reminder :\n- SAMPLE: meeting weekly besok jam 10:00', updated_at: ago(4), updated_by: 'Andi' });
  return db;
}
