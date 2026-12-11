// Reminder date and time, and browser notifications (demo mode).
import { DEMO_URL, finish, newPage, ok, watchErrors } from './helpers.mjs';
const stubN = () => { window.__n = []; class N { constructor(t, o) { this.t = t; this.o = o; window.__n.push(this); } close() {} static permission = 'default'; static async requestPermission() { N.permission = window.__deny ? 'denied' : 'granted'; return N.permission; } } window.Notification = N; };

{
  const p = await newPage();
  watchErrors(p);
  await p.addInitScript(stubN);
  await p.goto(DEMO_URL); await p.clock.runFor(2000); await p.waitForTimeout(800);
  const n = (s) => p.locator(s).count();
  const notes = () => p.evaluate(() => window.__n.map((x) => x.t + ' | ' + x.o.body.replace('\n', ' / ')));
  await p.click('.sb-notify button:has-text("On")'); await p.clock.runFor(500); await p.waitForTimeout(300);
  ok('switch on', (await p.getAttribute('.sb-notify button:has-text("On")', 'aria-checked')) === 'true');
  ok('due reminder notified once', (await notes()).length === 1, JSON.stringify(await notes()));
  await p.clock.runFor(60000); await p.waitForTimeout(200); ok('not repeated / 2-min not yet', (await notes()).length === 1);
  await p.clock.runFor(100000); await p.waitForTimeout(300); ok('2-minute reminder notified', (await notes()).length === 2, (await notes())[1]);
  await p.evaluate(() => window.__n[1].onclick()); await p.clock.runFor(300); await p.waitForTimeout(200);
  ok('click opens issue', (await n('.drawer')) === 1 && (await p.innerText('.drawer h2')).includes('2 minutes'));
 
  await p.evaluate(() => window.__n[0].onclick()); await p.clock.runFor(100); await p.waitForTimeout(200); ok('click with popup open only toasts', (await p.innerText('.drawer h2')).includes('2 minutes') && (await p.innerText('.toast')).includes('Close this popup'));
  await p.click('text=Change'); await p.fill('.remind-row input[type=time]', '11:30');
  await p.click('.pending-box .primary'); await p.clock.runFor(500); await p.waitForTimeout(300);
  ok('time shown in drawer', (await p.innerText('.pending-box')).includes('11:30 WIB'), await p.innerText('.pending-box'));
  ok('flag gone until 11:30', (await n('.drawer .badge:has-text("Remind date reached")')) === 0);
  await p.keyboard.press('Escape'); await p.evaluate(() => (location.hash = 'work-items/pending')); await p.clock.runFor(300); await p.waitForTimeout(200);
  ok('time in list', (await n('text=/11\\/12 11:30/')) >= 1);
  await p.clock.runFor(91 * 60000); await p.waitForTimeout(500); ok('changed reminder notified again at 11:30', (await notes()).length === 3, (await notes()).length);
  await p.click('.sb-notify button:has-text("Off")'); await p.clock.runFor(100); await p.reload(); await p.clock.runFor(1500); await p.waitForTimeout(500); ok('off stays off', (await notes()).length === 0);
  await p.evaluate(() => { window.__deny = true; }); await p.click('.sb-notify button:has-text("On")'); await p.clock.runFor(100); await p.waitForTimeout(200); ok('blocked -> off + message', (await p.innerText('.toast')).includes('blocked') && (await p.getAttribute('.sb-notify button:has-text("Off")', 'aria-checked')) === 'true');
}
await finish();
