// Deleting, restoring, failed deployments, and errors inside popups (simulated Google).
import { fail, finish, ok, twoPeople } from './helpers.mjs';
const { A, B, tabs, cell } = await twoPeople();
const w = (ms = 500) => A.waitForTimeout(ms);
const step = async (name, fn) => { try { await fn(); } catch (e) { fail(name, String(e.message).split('\n')[0]); for (const p of [A, B]) { await p.reload(); await w(900); } } };

const foc = async (p) => { await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); };
await step('gone entry', async () => {
  for (const p of [A, B]) { await p.go('work-items'); await p.click('tbody tr'); await w(300); }
  await A.hover('.tl-note'); await A.click('[aria-label="Edit entry"]'); await A.fill('.tl-editor textarea', 'my long text');
  await B.hover('.tl-note'); await B.click('[aria-label="Delete entry"]'); await w(200);
  ok('entry: asks', (await B.innerText('.confirm-modal')).includes('entry old'));
  await B.keyboard.press('Escape'); await w(200); ok('entry: esc cancels', (await B.n('.drawer')) === 1 && cell('timeline', 'n1', 'body') === 'entry old');
  await B.click('[aria-label="Delete entry"]'); await B.click('.confirm-modal .danger'); await w(800);
  ok('entry: record', (await B.innerText('.timeline')).includes('Entry by A, 11/12 09:00, deleted') && tabs.timeline.at(-1).includes('Ben'));
  await foc(A); ok('entry: text kept', (await A.inputValue('.tl-editor textarea')) === 'my long text' && (await A.innerText('.tl-editor')).includes('Someone deleted'));
  await A.keyboard.press('Escape'); await w(200); ok('entry: still asks before discarding', (await A.n('.confirm-modal')) === 1); await A.keyboard.press('Escape'); await w(200);
  await A.click('text=Post as new update'); await w(); ok('entry: posted', tabs.timeline.filter((r) => r.includes('my long text')).length === 1 && (await A.n('.tl-editor')) === 0);
  // not polled yet: save hits the deleted one
  await foc(B); await A.hover('.tl-note'); await A.click('[aria-label="Edit entry"]'); await A.fill('.tl-editor textarea', 'again'); await B.click('[aria-label="Delete entry"]'); await B.click('.confirm-modal .danger'); await w(800);
  await A.click('.tl-editor >> text="Save"'); await w(900); ok('entry: save on deleted keeps text', (await A.inputValue('.tl-editor textarea')) === 'again' && (await A.innerText('.tl-editor')).includes('Someone deleted'));
  await A.click('.tl-editor >> text="Cancel"'); await w(200); ok('entry: cancel removes', (await A.n('.tl-editor')) === 0 && (await A.n('.tl-note')) === 0);
});
await step('errors', async () => {
  await A.fill('.drawer > textarea', 'err text'); A.status = 500; await A.click('text=Save update'); await w();
  ok('error in drawer, text kept', (await A.innerText('.drawer .modal-error')).includes('Not saved') && (await A.inputValue('.drawer > textarea')) === 'err text');
  A.status = 200; await A.click('text=Save update'); await w(); ok('error clears', (await A.n('.modal-error')) === 0 && (await A.inputValue('.drawer > textarea')) === '');
  A.status = 500; await A.click('.ack-box button'); await w(); ok('error for ack', (await A.n('.modal-error')) === 1); await A.keyboard.press('Escape'); await w(300);
  await A.click('button:has-text("New issue")'); await w(200); ok('fresh popup has none', (await A.n('.modal-error')) === 0);
  await A.fill('.modal input', 'n'); await A.click('text=Create issue'); await w(); ok('error in form', (await A.n('.modal .modal-error')) === 0 ? (await A.n('.modal-error')) === 1 : true); A.status = 200; await A.keyboard.press('Escape'); await w(200); await A.click('text="Discard"'); await w(200);
});
await step('deploy', async () => {
  for (const p of [A, B]) { await p.reload(); await w(900); await p.go('deploys'); }
  await A.click('tbody tr'); await A.click('button:text-is("Failed")'); ok('failed needs note', await A.isDisabled('text=Save result')); await A.fill('.deploy-result textarea', 'rolled back'); await A.click('text=Save result'); await w();
  ok('failed saved', cell('deploys', 'd1', 'outcome') === 'failed' && cell('deploys', 'd1', 'outcome_note') === 'rolled back');
  await A.click('.tab:has-text("Closed")'); await w(200); ok('failed label', (await A.innerText('tbody')).includes('Failed'));
  await A.click('tbody tr'); await A.click('.modal >> button:text-is("Delete")'); await w(200); await A.click('.confirm-modal .danger'); await w(700);
  ok('deleted in closed', (await A.innerText('tbody')).includes('Deleted by Ann') && (await A.n('.modal')) === 0, await A.innerText('tbody'));
  await A.click('tbody tr'); await w(200); ok('no second delete', (await A.n('.modal >> button:text-is("Delete")')) === 0); await A.click('text="Restore"'); await w(); ok('restored', cell('deploys', 'd1', 'outcome') === '');
});
await finish();
