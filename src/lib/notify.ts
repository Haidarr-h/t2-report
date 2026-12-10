// Browser notifications for reminders. They only work while the app is open in a tab (there is no backend).
// The on/off choice and "already notified" list are kept per browser.

import { followUp } from './selectors';
import type { Item } from './types';

const ON_KEY = 't2:notify';
const SEEN_KEY = 't2:notified';

export const notifySupported = typeof window !== 'undefined' && 'Notification' in window;

export const notifyOn = () => notifySupported && Notification.permission === 'granted' && localStorage.getItem(ON_KEY) === '1';

/** Turn on (asks the browser for permission; call it from a click) or off. Returns whether it's on now. */
export async function setNotifyOn(on: boolean): Promise<boolean> {
  if (on && Notification.permission !== 'granted') await Notification.requestPermission();
  localStorage.setItem(ON_KEY, on ? '1' : '0');
  return notifyOn();
}

/** Reminders that are due and that this browser hasn't notified about yet. Each is returned only once. */
export function takeNewlyDue(items: Item[], now: number): Item[] {
  const key = (i: Item) => `${i.id} ${i.remind_at} ${i.remind_time}`;
  let seen: string[] = [];
  try {
    seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
  } catch {
    /* start over */
  }
  const due = items.filter((i) => followUp(i, now) === 'remind');
  localStorage.setItem(SEEN_KEY, JSON.stringify(due.map(key)));
  return due.filter((i) => !seen.includes(key(i)));
}

export function showReminders(due: Item[], open: (i: Item) => void, openList: () => void): void {
  const show = (title: string, body: string, tag: string, onClick: () => void) => {
    try {
      const n = new Notification(title, { body, tag }); // same tag in several tabs = one notification
      n.onclick = () => {
        window.focus();
        n.close();
        onClick();
      };
    } catch {
      /* not allowed here (e.g. Android): the issue is still flagged in the app */
    }
  };
  if (due.length > 3) return show(`${due.length} reminders are due`, due.map((i) => i.ticket_id || i.subject).join('\n'), 't2-reminders', openList);
  for (const i of due) show(`Reminder: ${i.ticket_id || 'issue'}`, `${i.subject}\n${i.pending_reason}`, `t2-${i.id}`, () => open(i));
}
