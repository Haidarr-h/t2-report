// Two people changing the same things, duplicate tickets, a lost connection and the wrong account (simulated Google).
import { fail, finish, ok, twoPeople } from './helpers.mjs';
const { A, B, tabs, cell, st } = await twoPeople();
const w = (ms = 500) => A.waitForTimeout(ms);
const DLG = '.conflict-modal';
const step = async (name, fn) => { try { await fn(); } catch (e) { fail(name, String(e.message).split('\n')[0]); for (const p of [A, B]) { await p.reload(); await w(900); } } };

await step('notes', async () => {
  for (const p of [A, B]) await p.go('notes');
  await A.fill('.notes-box', 'from Ann'); await B.fill('.notes-box', 'from Ben');
  await B.click('text=Save notes'); await w(); await A.click('text=Save notes'); await w();
  ok('notes: popup', (await A.n(DLG)) === 1 && cell('extra_notes', 'ho-extra', 'body') === 'from Ben');
  ok('notes: shows both', (await A.innerText(DLG)).includes('from Ben') && (await A.innerText(DLG)).includes('from Ann'));
 
  await A.keyboard.press('Escape'); await w(); ok('notes: go back keeps text', (await A.n(DLG)) === 0 && (await A.inputValue('.notes-box')) === 'from Ann');
  ok('notes: hint', (await A.innerText('.card')).includes('newer than the text'));
  await A.click('text=Save notes'); await w(); ok('notes: asks again', (await A.n(DLG)) === 1);
  await A.click('text=Keep mine'); await w(); ok('notes: keep mine', cell('extra_notes', 'ho-extra', 'body') === 'from Ann' && (await A.n('button:has-text("Discard")')) === 0);
  await B.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); ok('notes: B follows', (await B.inputValue('.notes-box')) === 'from Ann');
  await A.fill('.notes-box', 'A2'); await B.fill('.notes-box', 'B2'); await A.click('text=Save notes'); await w(); await B.click('text=Save notes'); await w(); await B.click('text=Use theirs'); await w();
  ok('notes: use theirs', (await B.inputValue('.notes-box')) === 'A2' && cell('extra_notes', 'ho-extra', 'body') === 'A2' && (await B.n('button:has-text("Discard")')) === 0);
});
await step('deploy', async () => {
  for (const p of [A, B]) { await p.go('deploys'); await p.click('tbody tr'); }
  await w(); await A.fill('textarea', 'ann note'); await B.fill('input[type=date]', '2026-12-20');
  await B.click('button:text-is("Save")'); await w(); await A.click('button:text-is("Save")'); await w();
  ok('deploy: both kept', cell('deploys', 'd1', 'notes') === 'ann note' && cell('deploys', 'd1', 'exec_date') === '2026-12-20' && (await A.n('.modal')) === 0);
  for (const p of [A, B]) { await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); await p.click('tbody tr'); } await w();
  await A.fill('textarea', 'A3'); await B.fill('textarea', 'B3'); await B.click('button:text-is("Success")'); await w();
  await A.click('button:text-is("Canceled")'); await A.click('text=Save result'); await w();
  ok('deploy: field popup', (await A.innerText(DLG)).includes('Additional notes'));
  await A.click('text=Keep mine'); await w(); ok('deploy: then result popup', (await A.innerText(DLG)).includes('Result'));
  await A.click('text=Use theirs'); await w(); ok('deploy: result', cell('deploys', 'd1', 'outcome') === 'success' && cell('deploys', 'd1', 'notes') === 'A3' && (await A.n('.modal')) === 0, JSON.stringify(tabs.deploys));
});
await step('deploy deleted', async () => {
  for (const p of [A, B]) { await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await p.click('.tab:has-text("Closed")'); await w(); await p.click('tbody tr'); await w(); }
  await A.fill('textarea', 'late'); await B.click('.modal >> button:text-is("Delete")'); await w(300); await B.click('.confirm-modal .danger'); await w(800); await A.click('button:text-is("Save")'); await w();
  ok('deploy: deleted stays deleted', cell('deploys', 'd1', 'outcome') === 'deleted' && cell('deploys', 'd1', 'notes') === 'A3' && (await A.innerText('.toast')).includes('deleted'));
  await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); ok('deploy: deleted banner', (await A.innerText('.modal')).includes('Copy anything') && (await A.inputValue('textarea')) === 'late');
  await A.keyboard.press('Escape'); await w(); await A.click('text=Discard'); await w();
});
await step('issue', async () => {
  for (const p of [A, B]) { await p.go('work-items'); await p.click('tbody tr'); await w(300); await p.click('.drawer >> text="Edit"'); }
  const f = (p, i) => p.locator('.drawer-head input').nth(i);
  await f(A, 1).fill('INCM-9'); await f(B, 0).fill('Ben subject'); await B.click('.drawer-head >> text="Save"'); await w(); await A.click('.drawer-head >> text="Save"'); await w();
  ok('issue: both kept', cell('issues', 'i1', 'subject') === 'Ben subject' && cell('issues', 'i1', 'ticket_id') === 'INCM-9');
  await B.evaluate(() => window.dispatchEvent(new Event('focus'))); await w();
  for (const p of [A, B]) await p.click('.drawer >> text="Edit"');
  await f(A, 0).fill('Ann s'); await f(B, 0).fill('Ben s'); await B.click('.drawer-head >> text="Save"'); await w(); await A.click('.drawer-head >> text="Save"'); await w();
  ok('issue: popup', (await A.n(DLG)) === 1); await A.click('text=Keep mine'); await w(); ok('issue: keep mine', cell('issues', 'i1', 'subject') === 'Ann s' && (await A.n('.drawer-head input')) === 0);
  for (const p of [A, B]) await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w();
  for (const p of [A, B]) { await p.hover('.tl-note'); await p.click('[aria-label="Edit entry"]'); }
  await A.fill('.tl-editor textarea', 'Ann e'); await B.fill('.tl-editor textarea', 'Ben e'); await B.click('.tl-editor >> text="Save"'); await w(); await A.click('.tl-editor >> text="Save"'); await w();
  ok('entry: popup', (await A.n(DLG)) === 1); await A.click('text=Use theirs'); await w(); ok('entry: use theirs', cell('timeline', 'n1', 'body') === 'Ben e' && (await A.n('.tl-editor')) === 0);
  for (const p of [A, B]) { await p.click('text="Set pending"'); await p.fill('.pending-box input:not([type])', p === A ? 'Vendor' : 'App owner'); }
  await B.click('.pending-box .primary'); await w(); await A.click('.pending-box .primary'); await w(); ok('pending: popup', (await A.innerText(DLG)).includes('App owner'));
  await A.click('text=Keep mine'); await w(); ok('pending: keep mine', cell('issues', 'i1', 'pending_reason') === 'Vendor' && (await A.n('.pending-box.editing')) === 0);
});
await step('lost connection', async () => {
  await A.fill('.drawer > textarea', 'once only'); st.lose = true; await A.click('text=Save update'); await w();
  ok('lost: text kept', (await A.inputValue('.drawer > textarea')) === 'once only'); await A.click('text=Save update'); await w();
  ok('lost: saved once', tabs.timeline.filter((r) => r.includes('once only')).length === 1 && (await A.inputValue('.drawer > textarea')) === '');
  await A.fill('.drawer > textarea', 'next one'); await A.click('text=Save update'); await w(); ok('lost: next update is new', tabs.timeline.filter((r) => r.includes('next one')).length === 1 && tabs.timeline.filter((r) => r.includes('once only')).length === 1);
});
await step('duplicate', async () => {
  for (const p of [A, B]) { await p.keyboard.press('Escape'); await w(300); await p.click('button:has-text("New issue")'); await p.locator('.modal input').nth(0).fill(p === A ? 'Ann dup' : 'Ben dup'); await p.locator('.modal input').nth(1).fill('INCM-77'); }
  await B.click('text=Create issue'); await w(); await A.click('text=Create issue'); await w();
  ok('dup: popup', (await A.n('.confirm-modal')) === 1 && (await A.innerText('.confirm-modal')).includes('Ben dup'));
  await A.click('text=Open theirs'); await w(700); ok('dup: opens theirs', (await A.innerText('.drawer h2')) === 'Ben dup' && tabs.issues.filter((r) => r[1] === 'INCM-77').length === 1);
  await A.keyboard.press('Escape'); await w(300); await A.click('button:has-text("New issue")'); await A.locator('.modal input').nth(0).fill('Ann anyway'); await A.locator('.modal input').nth(1).fill('INCM-77'); await w(); await A.click('text=Create issue'); await w();
  ok('dup: already warned -> saves', tabs.issues.some((r) => r[2] === 'Ann anyway'));
});
await step('wrong account', async () => {
  await A.fill('.drawer > textarea', 'keep me'); A.status = 401; await A.click('text=Save update'); await w(); A.status = 200; A.email = 'other@example.test'; await A.click('.session-bar button'); await w();
  ok('account: refused, text kept', (await A.innerText('.session-bar')).includes('Please sign in as Ann@example.test') && (await A.inputValue('.drawer > textarea')) === 'keep me', await A.innerText('body'));
  A.email = 'ann@example.test'; await A.click('.session-bar button'); await w(); ok('account: chooser + right one works', (await A.evaluate(() => window.__prompt)) === 'select_account' && (await A.n('.session-bar')) === 0 && (await A.inputValue('.drawer > textarea')) === 'keep me');
});
await finish();
