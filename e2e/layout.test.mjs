// Every page at real device sizes: nothing may stick out of the screen or be cut off, touch buttons must be big
// enough, and text must have enough contrast. Screenshots of each go to e2e/out.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { DEMO_URL, fail, finish, newPage, ok, watchErrors } from './helpers.mjs';

const axe = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const SIZES = [[320, 568], [360, 740], [390, 844], [430, 932], [844, 390], [600, 960], [820, 1180], [912, 1368], [1024, 768], [1180, 820], [1366, 768], [1920, 1080], [2560, 1440]];
const CONTRAST = new Set([390, 1366]); // also in dark mode

for (const [W, H] of SIZES)
  for (const scheme of CONTRAST.has(W) ? ['light', 'dark'] : ['light']) {
    const p = await newPage({ viewport: { width: W, height: H }, hasTouch: W < 1200, isMobile: W < 900, colorScheme: scheme });
    watchErrors(p);
    await p.goto(DEMO_URL);
    await p.waitForSelector('.stat-value');
    await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelector('.demo-banner')?.remove());
    let problems = 0;

    const check = async (name) => {
      const found = await p.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const list = [];
        if (document.documentElement.scrollWidth > vw) list.push('page scrolls sideways');
        const top = document.querySelector('[aria-modal]') ?? document.body;
        for (const e of top.querySelectorAll('button,a,input:not([type=checkbox]),select,textarea,h1,h2,.status,.ticket-chip')) {
          const q = e.getBoundingClientRect();
          if (!q.width || !q.height) continue;
          const id = `${e.tagName}.${e.className} "${(e.textContent || e.getAttribute('aria-label') || '').slice(0, 20)}"`;
          if (!e.closest('.tabs-row') && (q.right > vw + 1 || q.left < -1)) list.push('outside the screen: ' + id);
          if (e.matches('button,a,.status') && e.scrollWidth > e.clientWidth + 1) list.push('cut off: ' + id);
          if (matchMedia('(pointer: coarse)').matches && e.matches('button,a,select') && (q.height < 34 || q.width < 34)) list.push(`too small to touch: ${id} ${q.width | 0}x${q.height | 0}`);
        }
        return list;
      });
      if (CONTRAST.has(W)) {
        await p.evaluate(axe);
        const { violations } = await p.evaluate(() => globalThis.axe.run(document, { runOnly: ['color-contrast'] }));
        for (const v of violations) for (const x of v.nodes) found.push('low contrast: ' + x.target.join(' '));
      }
      problems += found.length;
      for (const f of found) fail(`${W}x${H} ${scheme} ${name}:`, f);
      await p.screenshot({ path: `layout-${W}-${scheme}-${name}.png` });
    };
    const go = async (h) => {
      await p.evaluate((x) => (location.hash = x), h);
      await p.waitForTimeout(250);
    };

    await check('dashboard');
    await go('work-items/all');
    await check('work-items');
    await p.locator('tbody tr', { hasText: '2 minutes after' }).click();
    await p.waitForTimeout(250);
    await check('issue');
    await p.click('.drawer >> text="Change"');
    await check('pending-form');
    await p.keyboard.press('Escape');
    await go('deploys');
    await check('deploys');
    await p.click('tbody tr');
    await p.click('button:text-is("Failed")');
    await check('deployment');
    await p.keyboard.press('Escape');
    await go('schedule');
    await p.click('button:text-is("Edit")');
    await check('schedule-empty');
    await p.locator('.schedule-table tbody tr').nth(1).locator('td').nth(1).click();
    await p.fill('[list=sch-roster]', 'Muhammad Sample Personname');
    await p.keyboard.press('Enter');
    await p.locator('.sch-team input').check();
    await check('schedule-shift');
    await p.click('.modal button:text-is("Save")');
    await p.waitForTimeout(400);
    await check('schedule');
    if (W < 700) {
      const box = await p.evaluate(() => { const h = document.querySelector('.schedule-table th:nth-child(2)'), c = document.querySelector('.schedule-table tbody tr:nth-child(2) td:nth-child(2)'); return [h, c].map((e) => Math.round(e.getBoundingClientRect().left)); });
      if (box[0] !== box[1]) fail(W + ' schedule: days not above their column', box.join());
    }
    await go('notes');
    await check('notes');
    await p.click('button:has-text("Export HO")');
    await p.waitForTimeout(200);
    await check('export');
    await p.keyboard.press('Escape');
    await p.click('button:has-text("New issue")');
    await p.fill('.modal input >> nth=0', 'INCM-20261211-00000010 again');
    await p.fill('.modal input >> nth=1', 'INCM-20261211-00000010');
    await check('new-issue');
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
    await check('discard');
    if (!problems) ok(`${W}x${H} ${scheme}`, true);
    await p.context().close();
  }
await finish();
