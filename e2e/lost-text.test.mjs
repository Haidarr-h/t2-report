// Nothing typed or saved may get lost: slow saves, late refreshes, a teammate closing the issue, no access, several tabs.
import { fail, fakeSheet, fakeSignIn, finish, GOOGLE_URL, newPage, ok, twoPeople } from './helpers.mjs';
const { A, B, tabs, cell } = await twoPeople();
const w = (ms = 600) => A.waitForTimeout(ms);
const step = async (name, fn) => { try { await fn(); } catch (e) { fail(name, String(e.message).split('\n')[0]); } };
const sync = async (p) => { await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); };
const BOX = '.drawer > textarea';
const inSheet = (t) => tabs.timeline.some((r) => r[7] === t);
for (const p of [A, B]) { await p.go('work-items'); await p.click('tbody tr'); }

await step('slow save', async () => {
  let slow = true;
  await A.route('**/*:batchUpdate', async (r) => { if (slow) await new Promise((x) => setTimeout(x, 1500)); return r.fallback(); });
  await A.fill(BOX, 'first'); await A.click('text=Save update'); await w(300); await A.locator(BOX).pressSequentially(' more'); await w(2200);
  ok('typed while saving is kept', inSheet('first') && (await A.inputValue(BOX)) === 'more', await A.inputValue(BOX));
  slow = false; await A.click('text=Save update'); await w(); ok('and saves as its own entry', inSheet('more') && inSheet('first') && (await A.inputValue(BOX)) === '');
});
await step('late refresh', async () => {
  let hold = true;
  await A.route('**/values:batchGet**', async (r) => {
    if (!hold) return r.fallback();
    hold = false;
    const json = { valueRanges: ['issues', 'timeline', 'extra_notes', 'deploys', 'schedule'].map((t) => ({ values: structuredClone(tabs[t]) })) };
    await new Promise((x) => setTimeout(x, 2000));
    await r.fulfill({ json });
  });
  await A.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(100);
  await A.fill(BOX, 'after refresh began'); await A.click('text=Save update'); await w(2800);
  ok('an older refresh does not hide it', (await A.innerText('.timeline')).includes('after refresh began'));
});
await step('teammate closes', async () => {
  await sync(B); await A.fill(BOX, 'still typing');
  await B.click('.drawer >> text="Close issue"'); await B.click('.confirm-modal .danger'); await w();
  await A.click('text=Save update'); await w(); ok('not added to the closed issue', !inSheet('still typing') && (await A.innerText('.toast')).includes('closed'));
  await sync(A); ok('text still there, with a notice', (await A.inputValue(BOX)) === 'still typing' && (await A.innerText('.drawer')).includes('This issue is closed'));
  await A.click('text=Reopen issue'); await w(); await A.click('text=Save update'); await w(); ok('reopen, then it saves', inSheet('still typing') && (await A.inputValue(BOX)) === '');
});
await step('duplicate by editing', async () => {
  const T = tabs.issues[1][5];
  tabs.issues.push(['i2', 'INCM-2', 'SAMPLE two', 'A', 'open', T, T, T]);
  await sync(A); await A.keyboard.press('Escape'); await w(300); await A.click('tbody tr:has-text("SAMPLE two")'); await w(300);
  const edit = async () => { await A.click('.drawer >> text="Edit"'); await A.locator('.drawer-head input').nth(1).fill('incm-1'); await A.click('.drawer-head >> text="Save"'); await w(); };
  await edit(); ok('asks', (await A.innerText('.confirm-modal')).includes('SAMPLE one') && cell('issues', 'i2', 'ticket_id') === 'INCM-2');
  await A.click('.confirm-modal >> text=Go back'); await w(300); ok('go back keeps the form', (await A.locator('.drawer-head input').nth(1).inputValue()) === 'incm-1');
  await A.click('.drawer-head >> text="Save"'); await w(); await A.click('text=Save anyway'); await w(); ok('save anyway', cell('issues', 'i2', 'ticket_id') === 'incm-1');
});
await step('no access', async () => {
  await A.fill(BOX, 'no access text'); A.status = 403; await A.click('text=Save update'); await w();
  ok('no access: stays, text kept', (await A.n('.signin')) === 0 && (await A.inputValue(BOX)) === 'no access text' && (await A.innerText('.modal-error')).includes('access'));
  A.status = 200; await A.click('text=Save update'); await w(); ok('then saves', inSheet('no access text'));
});
await step('deployment result', async () => {
  await B.keyboard.press('Escape'); await w(300); await B.go('deploys'); await B.click('tbody tr'); const save = B.locator('.modal button:text-is("Save")');
  await B.click('button:text-is("Failed")'); ok('Save waits for the note', await save.isDisabled());
  await B.fill('.deploy-result textarea', 'rolled back'); await save.click(); await w();
  ok('Save keeps the result', cell('deploys', 'd1', 'outcome') === 'failed' && cell('deploys', 'd1', 'outcome_note') === 'rolled back');
});
await step('two tabs', async () => {
  const t2 = await B.context().newPage(); await fakeSheet(t2, tabs, { status: 200 }); await t2.goto(GOOGLE_URL); await w(900);
  B.status = 401; await sync(B); ok('bar shown', (await B.n('.session-bar')) === 1); B.status = 200;
  await t2.evaluate(() => { const s = JSON.parse(localStorage.getItem('t2:google')); localStorage.setItem('t2:google', JSON.stringify({ ...s, accessToken: 'newtok', expiresAt: Date.now() + 3600e3 })); });
  await w(); ok('signing in in another tab clears it', (await B.n('.session-bar')) === 0);
  B.status = 401; await sync(B); B.status = 200; await t2.evaluate(() => { const s = JSON.parse(localStorage.getItem('t2:google')); localStorage.setItem('t2:google', JSON.stringify({ ...s, user: { ...s.user, email: 'other@example.test' } })); });
  await w(); ok('but not a different account', (await B.n('.session-bar')) === 1);
});
await step('no answer, and first load', async () => {
  const p = await newPage(); const st = { status: 500 }; await fakeSignIn(p, 'Zed', st); await fakeSheet(p, structuredClone(tabs), st); await p.goto(GOOGLE_URL); await p.waitForTimeout(800);
  ok('first load fails: can try again', (await p.innerText('.loading')).includes('simulated error')); st.status = 200; await p.click('text=Try again'); await p.waitForTimeout(800); ok('then loads', (await p.locator('.sidebar').count()) === 1);
  await p.evaluate(() => (location.hash = 'work-items')); await p.click('tbody tr >> nth=0'); await p.fill(BOX, 'hangs'); await p.route('**/*:batchUpdate', () => {});
  await p.click('text=Save update'); await p.waitForTimeout(500); await p.clock.runFor(31_000); await p.waitForTimeout(400);
  ok('gives up after 30 seconds, text kept', (await p.innerText('.modal-error')).includes('30 seconds') && (await p.inputValue(BOX)) === 'hangs' && (await p.locator('.saving-pill').count()) === 0);
});
await finish();
