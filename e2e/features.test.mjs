// Search in updates, reopening a closed ticket, the "changed this shift" marks and the quick texts (demo mode).
import { DEMO_URL, fail, finish, newPage, ok, watchErrors } from './helpers.mjs';

const p = await newPage();
watchErrors(p);
await p.goto(DEMO_URL);
await p.waitForSelector('.stat-value');
await p.waitForTimeout(500);
const w = (ms = 300) => p.waitForTimeout(ms);
const n = (s) => p.locator(s).count();
const step = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    fail(name, e.message.split('\n')[0]);
    await p.screenshot({ path: 'fail-features.png' });
    await p.goto(DEMO_URL);
    await w(800);
  }
};

await step('search', async () => {
  await p.evaluate(() => (location.hash = 'work-items/all'));
  await w();
  await p.fill('.filter-row input', 'DIBERSIHKAN');
  await w();
  ok('finds a word in an update', (await n('tbody tr')) === 1 && (await p.innerText('tbody mark')) === 'dibersihkan');
  await p.fill('.filter-row input', 'issue created');
  await w();
  ok('not in automatic entries', (await n('tbody tr')) === 0);
  await p.fill('.filter-row input', '');
  await w();
  ok('cleared', (await n('tbody tr')) === 12 && (await n('mark')) === 0);
});

await step('quick texts', async () => {
  await p.locator('tbody tr', { hasText: 'fresh issue' }).click();
  await w();
  const box = '.drawer > textarea';
  await p.click('.quick-updates >> text=Sudah FU, menunggu balasan');
  ok('fills the box', (await p.inputValue(box)) === 'Sudah FU, menunggu balasan');
  ok('cursor is in the box', await p.evaluate((s) => document.activeElement === document.querySelector(s), box));
  await p.keyboard.type(' dari app owner');
  await p.click('.quick-updates >> text=False positive');
  ok('keeps what was typed', (await p.inputValue(box)) === 'Sudah FU, menunggu balasan dari app owner\nFalse positive', await p.inputValue(box));
  await p.keyboard.press('Control+Enter');
  await w(500);
  ok('saves', (await p.innerText('.timeline')).includes('dari app owner') && (await p.inputValue(box)) === '');
  await p.keyboard.press('Escape');
  await w();
});

await step('closed ticket', async () => {
  await p.click('button:has-text("New issue")');
  await p.fill('.modal input >> nth=0', 'it is back | INCM-20261211-00000010');
  await p.locator('.modal input').nth(0).dispatchEvent('change');
  await p.fill('.modal input >> nth=1', 'INCM-20261211-00000010');
  await w();
  ok('warns', (await p.innerText('.closed-dup')).includes('closed by Sari') && (await p.isEnabled('text=Create issue')));
  await p.screenshot({ path: 'features-closed.png' });
  await p.click('text=Reopen it instead');
  await w(500);
  ok('reopens and opens it', (await p.innerText('.drawer h2')).includes('closed this month') && (await p.innerText('.drawer .badges')).includes('Open') && (await p.innerText('.timeline')).includes('Issue reopened'));
  await p.keyboard.press('Escape');
  await w();
});

await step('marks', async () => {
  await p.click('button:has-text("Export HO")');
  await w();
  const text = () => p.inputValue('.export-preview');
  ok('updated issue marked', (await text()).includes('[UPDATED] [Alert] SAMPLE: fresh issue') && (await text()).includes('[UPDATED] [Alert] SAMPLE: closed this month'));
  ok('untouched issue not marked', (await text()).includes('. [Investigation] SAMPLE: never'));
  await p.screenshot({ path: 'features-export.png' });
  await p.click('text=Mark what changed this shift');
  await w();
  ok('can be switched off', !(await text()).includes('[UPDATED]'));
  await p.keyboard.press('Escape');
  await w();
});

await step('quick input (#new-issue and paste)', async () => {
  await p.evaluate(() => (location.hash = 'new-issue?subject=' + encodeURIComponent('[Alert] Deep link test | INCM-20261214-00007777') + '&raised_by=Suhairi'));
  await w();
  ok('opens prefilled modal', (await p.inputValue('.modal input >> nth=0')) === '[Alert] Deep link test | INCM-20261214-00007777');
  ok('prefills ticket', (await p.inputValue('.modal input >> nth=1')) === 'INCM-20261214-00007777');
  ok('prefills raised_by', (await p.inputValue('.modal input >> nth=2')) === 'Suhairi');
  await p.click('button:has-text("Paste WA / email")');
  await w();
  await p.fill('.modal textarea', '*2. Andi* | 14/12 11:00\n*Subject:* [Finding] Memory leak | INCM-20261214-00008888');
  await w();
  ok('paste updates subject', (await p.inputValue('.modal input >> nth=0')) === '[Finding] Memory leak | INCM-20261214-00008888');
  ok('paste updates ticket', (await p.inputValue('.modal input >> nth=1')) === 'INCM-20261214-00008888');
  ok('paste updates raised_by', (await p.inputValue('.modal input >> nth=2')) === 'Andi');
  await p.click('button:has-text("Create issue")');
  await w(500);
  ok('creates issue and opens drawer', (await p.innerText('.drawer h2')).includes('Memory leak'));
});
await finish();
