// Esc inside VS Code's built-in browser, which takes the key for itself.
import { DEMO_URL as U, finish, newPage, ok, watchErrors } from './helpers.mjs';
// Same Esc handling as VS Code's built-in browser.
const vscode = () => window.addEventListener('keydown', (e) => { if (e.defaultPrevented || e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); window.__grabbed = (window.__grabbed || 0) + 1; });
const p = await newPage({ colorScheme: 'dark' });
watchErrors(p);
await p.addInitScript(vscode);
await p.goto(U);
await p.waitForTimeout(1500);
const n = (s) => p.locator(s).count();
const w = (ms = 250) => p.waitForTimeout(ms);
const esc = async () => { await p.keyboard.press('Escape'); await w(); };
ok('auto sample data', (await p.locator('.stat-value').first().innerText()) === '4');
for (const [name, open] of [['new', () => p.click('button:has-text("New issue")')], ['export', () => p.click('button:has-text("Export HO")')]]) { await open(); await w(); await esc(); ok('esc ' + name, (await n('[aria-modal]')) === 0); }
await p.evaluate(() => (location.hash = 'deploys')); await w();
await p.click('text=New deployment'); await w(); await esc(); ok('esc deploy', (await n('[aria-modal]')) === 0);
await p.evaluate(() => (location.hash = 'work-items/stale')); await w();
ok('48h sample is listed', (await n('tbody tr:has-text("edit my subject")')) === 1);
await p.click('tbody tr:has-text("edit my subject")'); await w();
await p.hover('.tl-note'); await p.locator('[aria-label="Edit entry"]').first().click(); await p.locator('.tl-editor textarea').fill('zzz'); await esc();
ok('entry asks once', (await n('[role=alertdialog]')) === 1); await esc(); ok('esc keeps entry', (await n('[role=alertdialog]')) === 0 && (await n('.tl-editor')) === 1);
await p.locator('.tl-editor textarea').focus(); await esc(); await p.click('[role=alertdialog] .danger'); await w(); ok('drawer still open', (await n('.drawer')) === 1); await esc(); ok('drawer esc', (await n('.drawer')) === 0);
await p.evaluate(() => (location.hash = 'work-items/closed')); await w();
await p.click('.period-filter select'); await w(400);
await p.keyboard.press('ArrowUp'); await p.keyboard.press('Enter'); await w(); ok('select by keyboard', (await p.evaluate(() => location.hash)).endsWith('last-month'));
await p.click('button:has-text("Export HO")'); await w();
await p.click('.export-modal select >> nth=0'); await w(400);
await esc(); ok('esc closes dropdown only', (await n('.export-modal')) === 1 && (await p.evaluate(() => !document.querySelector('select:open'))));
await esc(); ok('2nd esc closes export', (await n('.export-modal')) === 0);
await finish();
