// Team schedule: two people on one shift, the popups, and early renewal of the sign-in (simulated Google).
import { fail, finish, ok, twoPeople } from './helpers.mjs';
const { A, B, tabs } = await twoPeople();
const w = (ms = 600) => A.waitForTimeout(ms);
const step = async (name, fn) => { try { await fn(); } catch (e) { fail(name, String(e.message).split('\n')[0]); } };
const DAYS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11'];
for (const d of DAYS) for (const [s, n] of [['S1', 'Amy Sample'], ['S2', 'Bob Sample'], ['S3', 'Cid Sample']]) tabs.schedule.push([`${d}|${s}|${n}`, d, s, n, '', '', '']);
const rows = () => tabs.schedule.slice(1).filter((r) => r[0] !== '#deleted');
const s1 = () => rows().filter((r) => r[0].startsWith('2026-12-11|S1')).map((r) => r[3] + (r[6] ? '*' : '')).sort().join();
const open = async (p) => { await p.locator('.schedule-table tbody tr').nth(1).locator('td').nth(5).click(); };
const sync = async (p) => { await p.evaluate(() => window.dispatchEvent(new Event('focus'))); await w(); };
const add = async (p, n) => { await p.fill('[list=sch-roster]', n); await p.keyboard.press('Enter'); };
const save = async (p) => { await p.click('.modal button:text-is("Save")'); await w(); };
for (const p of [A, B]) { await p.reload(); await w(900); await p.go('schedule'); await p.click('button:text-is("Edit")'); }

await step('menu', async () => ok('menu: each page once', (await A.locator('.sb-link').count()) === 5));
await step('merge', async () => {
  await open(A); await open(B); await add(A, 'Dee New'); await add(B, 'Eli New'); await save(A); await save(B);
  ok('both added people are kept', s1() === 'Amy Sample,Dee New,Eli New', s1());
});
await step('clash', async () => {
  await sync(A); await sync(B); await open(A); await open(B);
  await A.click('[aria-label="Remove Amy Sample"]'); await B.locator('.sch-team li:has-text("Amy") input').check(); await save(A); await save(B);
  ok('same person: asks', (await B.n('.conflict-modal')) === 1 && s1() === 'Dee New,Eli New', s1());
  await B.click('text=Keep mine'); await w(); ok('keep mine', s1() === 'Amy Sample*,Dee New,Eli New' && (await B.n('.modal')) === 0, s1());
  await sync(A); await sync(B); await open(A); await open(B);
  await A.click('[aria-label="Remove Dee New"]'); await B.locator('.sch-team li:has-text("Dee") input').check(); await save(A); await save(B);
  await B.click('text=Use theirs'); await w(); ok('use theirs', s1() === 'Amy Sample*,Eli New' && (await B.n('.modal')) === 0, s1());
});
await step('generate', async () => {
  await sync(A); const n = rows().length; await A.click('text=Generate next week'); await w(); ok('next week filled', rows().length > n && rows().some((r) => r[0] === '2026-12-14|S3|Amy Sample'));
  await A.click('text=This week'); await A.click('text=Generate next week'); await w(); ok('filled week: asks first', (await A.n('.confirm-modal')) === 1);
  await A.click('.confirm-modal >> text=Cancel'); await w(); ok('cancel closes', (await A.n('.modal')) === 0);
});
await step('remove person', async () => {
  await A.click('text=Remove person'); await A.selectOption('.modal select', 'Cid Sample'); await A.click('.modal .danger'); await w();
  ok('removed from today on', !rows().some((r) => r[3] === 'Cid Sample' && r[1] >= '2026-12-11') && rows().some((r) => r[3] === 'Cid Sample' && r[1] < '2026-12-11'));
});
await step('clear', async () => {
  await A.click('text=Clear all'); ok('clear: locked until typed', await A.locator('.modal .danger').isDisabled());
  await A.fill('.modal input', 'delete'); await A.click('.modal .danger'); await w(); ok('cleared', rows().length === 0);
});

// ---------- Renewing the sign-in before it expires ----------
const email = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('t2:google'))?.user.email);
const token = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('t2:google'))?.accessToken);
const soon = async (p) => {
  await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('t2:google')); localStorage.setItem('t2:google', JSON.stringify({ ...s, accessToken: 'tok', expiresAt: Date.now() + 5 * 60e3 })); });
  await p.reload(); await w(900);
};
await step('renew', async () => {
  await soon(A); await A.keyboard.press('a'); await w(); ok('no renewal by itself or on a key', (await token(A)) === 'tok');
  await A.go('notes'); await A.click('.notes-box'); await w(); ok('no renewal when clicking into a text box', (await token(A)) === 'tok');
  await A.click('h1'); await w(); ok('renewed on a click', (await token(A)) === 'tok2');
  B.email = 'other@example.test'; await soon(B); await B.click('h1'); await w();
  ok('another account is refused', (await token(B)) === 'tok' && (await email(B)) === 'Ben@example.test', await email(B));
  B.email = 'Ben@example.test'; await soon(B); await B.click('[aria-label="Sign out"], button:has-text("Sign out")'); await w();
  ok('sign out stays signed out', (await B.evaluate(() => localStorage.getItem('t2:google'))) === null);
});
await finish();
