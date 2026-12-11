// The Google session expires while someone is typing (simulated Google).
import { fakeSheet, fakeSignIn, finish, GOOGLE_URL, newPage, ok, watchErrors } from './helpers.mjs';
{
  const tabs = { issues: [['id', 'ticket_id', 'subject', 'raised_by', 'status', 'created_at', 'updated_at', 'last_activity_at'], ['i1', 'INCM-1', 'SAMPLE one', 'A', 'open', '2026-12-01T10:00:00+07:00', '2026-12-01T10:00:00+07:00', '2026-12-01T10:00:00+07:00']], timeline: [['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body']], extra_notes: [['id', 'body', 'updated_at', 'updated_by']], deploys: [['id', 'ref', 'exec_date']] };
  const state = { status: 200 };
  const p = await newPage({ viewport: { width: 1097, height: 717 } });
  watchErrors(p);
  await fakeSignIn(p, 'Tester', state);
  await fakeSheet(p, tabs, state);
  const n = (s) => p.locator(s).count(); const w = (ms = 400) => p.waitForTimeout(ms);
  await p.goto(GOOGLE_URL + '#work-items'); await w(1500);
  ok('loads from sheet', (await n('tbody tr')) === 1);
  await p.click('tbody tr'); await w(); await p.fill('.drawer > textarea', 'MY UNSAVED TEXT');
  state.status = 401; await p.click('text=Save update'); await w(800);
  ok('bar shown, text kept', (await n('.session-bar')) === 1 && (await p.inputValue('.drawer > textarea')) === 'MY UNSAVED TEXT');
  await p.focus('.drawer > textarea'); let hit = false; for (let i = 0; i < 20; i++) { await p.keyboard.press('Tab'); if (await p.evaluate(() => !!document.activeElement.closest('.session-bar'))) hit = true; } ok('bar reachable by Tab', hit);
  await p.evaluate(() => (window.__cancel = true)); await p.click('.session-bar button'); await w(); ok('cancelled sign-in keeps text', (await p.innerText('.session-bar')).includes('cancelled') && (await p.inputValue('.drawer > textarea')) === 'MY UNSAVED TEXT');
  state.status = 200; await p.evaluate(() => (window.__cancel = false)); await p.click('.session-bar button'); await w(900);
  ok('bar gone, popup + text still there', (await n('.session-bar')) === 0 && (await p.inputValue('.drawer > textarea')) === 'MY UNSAVED TEXT');
  await p.click('text=Save update'); await w(900); ok('then saves', tabs.timeline.some((r) => r.includes('MY UNSAVED TEXT')) && (await p.inputValue('.drawer > textarea')) === '');
  ok('remind_time column added', tabs.issues[0].includes('remind_time'));
  await p.hover('.tl-note'); await p.locator('[aria-label="Delete entry"]').first().click(); await w(); await p.click('.confirm-modal .danger'); await w(900);
  ok('delete marks row', tabs.timeline[1][0] === '#deleted' && tabs.timeline[1].slice(1).every((x) => x === '') && (await n('.tl-note')) === 0, JSON.stringify(tabs.timeline[1]));
  await p.fill('.drawer > textarea', 'after delete'); await p.click('text=Save update'); await w(900); ok('append after delete', tabs.timeline.length === 4 && tabs.timeline[2].some((x) => / deleted$/.test(x)) && (await n('.tl-note')) === 1);
  // token expiry while idle
  await p.fill('.drawer > textarea', 'idle text'); state.status = 401; await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(800); ok('idle expiry: bar, text kept', (await n('.session-bar')) === 1 && (await p.inputValue('.drawer > textarea')) === 'idle text');
}
await finish();
