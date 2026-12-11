// Popups, unsaved text, keyboard, the 48h flag, deployments, filters, search and Notes (demo mode).
import { DEMO_URL as U, fail, finish, newPage, ok, watchErrors } from './helpers.mjs';
const p = await newPage();
watchErrors(p);
const w = (ms = 250) => p.waitForTimeout(ms);
const go = async (h) => { await p.evaluate((x) => (location.hash = x), h); await w(); };
const n = (s) => p.locator(s).count();
const hash = () => p.evaluate(() => location.hash);
const DIS = '[role=alertdialog]';
const inDlg = () => p.evaluate(() => !!document.activeElement.closest('[aria-modal]'));
async function step(name, fn) { try { await fn(); } catch (e) { fail(name, String(e.message).split('\n')[0]); await p.goto(U); await w(500); } }

await p.goto(U); await w(1500);
await p.click('text=Load sample data'); await w();
ok('sample data: asks', (await n(DIS)) === 1);
await p.click(DIS + ' .danger'); await w(600);

ok('greeting', !(await p.innerText('.hero')).includes('night'));
ok('no small title', (await n('.crumb-title')) === 0);

await step('drawer', async () => {
  await go('work-items');
  ok('top search hidden on work items', (await n('.top-search')) === 0);
  const row = p.locator('tbody tr', { hasText: 'edit my subject' });
  await row.focus(); await p.keyboard.press('Enter'); await w();
  ok('focus moves in', await inDlg());
  let stay = true;
  for (let i = 0; i < 25; i++) { await p.keyboard.press('Tab'); stay &&= await inDlg(); }
  for (let i = 0; i < 25; i++) { await p.keyboard.press('Shift+Tab'); stay &&= await inDlg(); }
  ok('tab trapped', stay);
  await p.keyboard.press('Escape'); await w();
  ok('clean esc closes, no popup', (await n('.drawer')) === 0 && (await n(DIS)) === 0);
  ok('focus back to row', await p.evaluate(() => document.activeElement.tagName === 'TR'), await p.evaluate(() => document.activeElement.tagName));
  await row.click(); await w();
  await p.fill('.drawer > textarea', 'DRAFT');
  await p.keyboard.press('Escape'); await w();
  ok('esc asks', (await n(DIS)) === 1);
  ok('keep focused', (await p.evaluate(() => document.activeElement.innerText)) === 'Keep editing');
  await p.keyboard.press('Escape'); await w();
  ok('esc keeps editing + draft + focus', (await n(DIS)) === 0 && (await p.inputValue('.drawer > textarea')) === 'DRAFT' && await p.evaluate(() => document.activeElement.tagName === 'TEXTAREA'));
  await p.mouse.click(300, 600); await w(); ok('outside asks', (await n(DIS)) === 1);
  await p.click('text=Keep editing'); await w();
  await p.click('[aria-label="Close panel"]'); await w(); ok('x asks', (await n(DIS)) === 1);
  await p.click(DIS + ' >> text=Discard >> nth=-1'); await w(); ok('discard closes', (await n('.drawer')) === 0);
});
await step('48h', async () => {
  await go('work-items/stale'); const before = await n('tbody tr');
  await p.locator('tbody tr', { hasText: 'edit my subject' }).click(); await w();
  await p.click('.drawer button:has-text("Edit") >> nth=0'); await p.locator('.drawer input').first().fill('SAMPLE: subject changed');
  await p.keyboard.press('Escape'); await w(); ok('subject edit counts as unsaved', (await n(DIS)) === 1); await p.click('text=Keep editing');
  await p.click('.drawer .primary:has-text("Save") >> nth=0'); await w(400);
  await p.keyboard.press('Escape'); await w();
  ok('still flagged after subject edit', before === 4 && (await n('tbody tr')) === 4, before + '->' + (await n('tbody tr')));
  await p.locator('tbody tr', { hasText: 'subject changed' }).click(); await w(); await p.fill('.drawer > textarea', 'real update'); await p.click('text=Save update'); await w(400);
  await p.hover('.tl-note'); await p.locator('[aria-label="Edit entry"]').first().click(); await w(); await p.locator('.tl-editor textarea').fill('changed');
  await p.keyboard.press('Escape'); await w(); ok('entry esc asks once', (await n(DIS)) === 1);
  await p.click(DIS + ' .danger'); await w(); ok('entry cancelled, drawer open', (await n('.drawer')) === 1 && (await n('.tl-editor')) === 0);
  await p.keyboard.press('Escape'); await w();
  ok('drawer closes clean', (await n('.drawer')) === 0);
  ok('flag cleared by written update', (await n('tbody tr')) === 3);
});
await step('new issue', async () => {
  await p.click('button:has-text("New issue")'); await w();
  ok('autofocus', await p.evaluate(() => document.activeElement.tagName === 'INPUT'));
  await p.keyboard.press('Escape'); await w(); ok('new: clean esc closes', (await n('[role=dialog]')) === 0);
  ok('focus back to button', (await p.evaluate(() => document.activeElement.innerText)).includes('New issue'));
  await p.click('button:has-text("New issue")'); await w(); await p.keyboard.type('Draft subj'); await p.mouse.click(5, 5); await w(); ok('new asks', (await n(DIS)) === 1);
  await p.click('text=Keep editing'); await w(); await p.click('text=Create issue'); await w(500);
  ok('created -> drawer w/ focus', (await n('.drawer')) === 1 && await inDlg()); await p.keyboard.press('Escape'); await w(); ok('drawer closed', (await n('[aria-modal]')) === 0);
});
await step('close issue', async () => {
  await go('work-items');
  const row = p.locator('tbody tr', { hasText: 'never updated' });
  await row.click(); await w(); await p.fill('.drawer > textarea', 'closing note');
  await p.click('.drawer >> text="Close issue"'); await w();
  ok('close: asks', (await p.innerText(DIS)).includes('never updated') && (await p.innerText(DIS)).includes('update is saved too')); await p.screenshot({ path: 'popups-close.png' });
  ok('close: Cancel focused', (await p.evaluate(() => document.activeElement.innerText)) === 'Cancel');
  await p.keyboard.press('Escape'); await w(); ok('close: Esc cancels', (await n(DIS)) === 0 && (await p.inputValue('.drawer > textarea')) === 'closing note');
  await p.click('.drawer >> text="Close issue"'); await p.click(DIS + ' .danger'); await w(500);
  ok('close: closed, update kept', (await p.innerText('.drawer .badges')).includes('Closed by') && (await p.innerText('.timeline')).includes('closing note'));
  ok('closed: timeline locked, details editable', (await n('.tl-note')) === 1 && (await n('.tl-edit')) === 0 && (await n('.head-actions >> text="Edit"')) === 1);
  await p.click('text=Reopen issue'); await w(500); ok('reopened: unlocked', (await n('.tl-edit')) === 2);
  await p.hover('.tl-note'); await p.click('[aria-label="Edit entry"]'); await p.keyboard.press('End'); await p.keyboard.type(' changed');
  await p.click('.drawer >> text="Close issue"'); await p.click(DIS + ' .danger'); await w(500);
  ok('closed while editing: text kept, cannot save', (await p.innerText('.tl-editor')).includes('was closed') && (await p.inputValue('.tl-editor textarea')) === 'closing note changed' && (await p.isDisabled('.tl-editor .primary')));
  await p.click('.tl-editor >> text="Cancel"'); await w();
  await p.keyboard.press('Escape'); await w(); ok('close: off the list', (await row.count()) === 0);
});
await step('ack all', async () => {
  await go('dashboard'); await p.click('.panel-head >> text=Ack all'); await w();
  ok('ack all: asks', (await p.innerText(DIS)).includes('rechecked the emails')); await p.screenshot({ path: 'popups-ack.png' });
  await p.click(DIS + ' >> text="Cancel"'); await w(); ok('ack all: cancel', (await n(DIS)) === 0 && (await n('.panel-head >> text=Ack all')) === 1);
  await p.click('.panel-head >> text=Ack all'); await p.click(DIS + ' .primary'); await w(500); ok('ack all: done', (await n('.panel-head >> text=Ack all')) === 0 && (await n(DIS)) === 0);
});
await step('deploys', async () => {
  await go('deploys'); ok('3 open incl needs result', (await n('tbody tr')) === 3 && (await n('text=Needs result')) === 1);
  await p.locator('tbody tr', { hasText: 'date passed' }).click(); await w(); await p.keyboard.press('Escape'); await w(); ok('deploy esc', (await n('[role=dialog]')) === 0);
  await p.click('text=New deployment'); await w(); await p.keyboard.type('CRQ9'); await p.keyboard.press('Escape'); await w(); ok('deploy asks', (await n(DIS)) === 1); await p.click(DIS + ' .danger'); await w();
  await p.locator('tbody tr', { hasText: 'date passed' }).click(); await w(); await p.locator('.result-btns button').first().click(); await w(500); ok('result closes it', (await n('tbody tr')) === 2 && (await n('[aria-modal]')) === 0);
});
await step('closed filter', async () => {
  await go('dashboard'); const c = (await p.locator('.stat-value').allInnerTexts())[4]; await p.click('.stat-card >> nth=4'); await w();
  ok('card -> this month', (await hash()).endsWith('this-month') && String(await n('tbody tr')) === c, await hash());
  await p.selectOption('.period-filter select', 'last-month'); await w(); ok('last month', (await n('tbody tr')) === 1);
  await p.selectOption('.period-filter select', 'all'); await w(); ok('all', (await n('tbody tr')) === 4);
});
await step('search', async () => {
  await go('dashboard'); await p.focus('.top-search input'); await p.keyboard.type('subject', { delay: 60 }); await w();
  ok('typing continues', (await p.inputValue('.filter-row input')) === 'subject' && await p.evaluate(() => document.activeElement.tagName === 'INPUT'), await p.inputValue('.filter-row input')); await p.fill('.filter-row input', '');
});
await step('notes', async () => {
  await go('notes'); ok('lede', !(await p.innerText('.lede')).includes('deploy'));
  await p.locator('.notes-box').fill('hello draft'); await p.click('.sb-link >> nth=0'); await w();
  ok('notes asks, stays', (await n(DIS)) === 1 && (await hash()) === '#notes'); await p.click('text=Keep editing'); await w(); ok('draft kept', (await p.inputValue('.notes-box')) === 'hello draft');
  await p.click('.sb-link >> nth=0'); await w(); await p.click(DIS + ' .danger'); await w(); ok('left', (await hash()) === '#dashboard' && (await n('.stat-card')) === 5);
  await go('notes'); await p.locator('.notes-box').fill('saved text\n\n'); await p.click('text=Save notes'); await w(500); await p.click('.sb-link >> nth=0'); await w(); ok('saved: no popup', (await n(DIS)) === 0 && (await hash()) === '#dashboard');
});
await step('export', async () => {
  await p.click('button:has-text("Export HO")'); await w();
  const head = async () => (await p.inputValue('.export-preview')).split('\n')[0];
  ok('automatic shift', (await head()) === 'HO Shift 1 ke Shift 2 (11/12/2026) :'); for (const [v, x] of [['1', 'HO Shift 1 ke Shift 2 (11/12/2026) :'], ['2', 'HO Shift 2 ke Shift 3 (10/12/2026) :'], ['3', 'HO Shift 3 ke Shift 1 (10/12/2026) :']]) { await p.locator('.export-modal select').first().selectOption(v); await w(100); ok('shift ' + v, (await head()) === x, await head()); }
  await p.keyboard.press('Escape'); await w(); ok('export esc', (await n('[role=dialog]')) === 0);
});
await finish();
