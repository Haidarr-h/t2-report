// Shared by the browser tests. Start them with `npm run test:browser`, not directly.
import { chromium } from 'playwright-core';

export const DEMO_URL = process.env.DEMO_URL;
export const GOOGLE_URL = process.env.GOOGLE_URL;
if (!DEMO_URL || !GOOGLE_URL) {
  console.error('Run: npm run test:browser');
  process.exit(1);
}

/** The app's clock in every test: 10:00 WIB (shift 1). */
export const NOW = new Date('2026-12-11T10:00:00+07:00');

export const browser = await chromium.launch({ channel: 'msedge', headless: true });

export async function newPage(options = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', ...options });
  // Nothing but the app itself and web fonts may be loaded. Tests that need "Google" answer the calls themselves.
  await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/]|fonts\.)/, (r) => {
    fail('unexpected request', r.request().url());
    return r.abort();
  });
  const page = await context.newPage();
  await page.clock.install({ time: NOW });
  // The app has its own popups: a browser one (confirm, alert) is a mistake. Except "Leave site?".
  page.on('dialog', (d) => {
    if (d.type() !== 'beforeunload') fail('browser popup instead of ConfirmDialog:', d.message());
    return d.accept();
  });
  return page;
}

export function ok(name, pass, detail = '') {
  if (pass) console.log('  ok  ', name);
  else fail(name, detail);
}
export function fail(name, detail = '') {
  console.log('  FAIL', name, detail);
  process.exitCode = 1;
}

/** Report app errors, except the ones a test causes on purpose. */
export const watchErrors = (page, expected = /session expired|Failed to fetch/i) =>
  page.on('pageerror', (e) => expected.test(e.message) || fail('app error', e.message));

export async function finish() {
  await browser.close();
}

// ---------- A stand-in for the Google Sheet ----------

const ORDER = ['issues', 'timeline', 'extra_notes', 'deploys', 'schedule'];
const texts = (r) => r.values.map((v) => v.userEnteredValue?.stringValue ?? '');

/** Answer the app's Sheet calls from `tabs` (tab name -> rows). `state.status` != 200 makes every call fail; `state.lose` drops one answer after saving. */
export async function fakeSheet(page, tabs, state) {
  tabs.schedule ??= [['id', 'date', 'shift', 'name', 'updated_by', 'updated_at', 'status']];
  await page.route('https://sheets.googleapis.com/**', (r) => {
    if (state.status !== 200) return r.fulfill({ status: state.status, json: { error: { message: 'simulated error' } } });
    const path = decodeURIComponent(r.request().url().split('/spreadsheets/SHEET')[1]);
    if (path.startsWith('?fields')) return r.fulfill({ json: { sheets: ORDER.map((title, sheetId) => ({ properties: { title, sheetId } })) } });
    if (path.startsWith('/values:batchGet')) return r.fulfill({ json: { valueRanges: ORDER.map((t) => ({ values: tabs[t] })) } });
    if (path !== ':batchUpdate') {
      fail('unexpected Sheet call', path);
      return r.abort();
    }
    for (const { updateCells: u, appendCells: a } of r.request().postDataJSON().requests) {
      if (a) tabs[ORDER[a.sheetId]].push(...a.rows.map(texts));
      else {
        const row = (tabs[ORDER[u.range.sheetId]][u.range.startRowIndex] ??= []);
        texts(u.rows[0]).forEach((v, i) => (row[u.range.startColumnIndex + i] = v));
      }
    }
    if (state.lose) {
      state.lose = false;
      return r.abort();
    }
    return r.fulfill({ json: {} });
  });
}

/** A value in the stand-in Sheet, by row id and column name. */
export const cellOf = (tabs, tab, id, col) => tabs[tab].find((r) => r[0] === id)?.[tabs[tab][0].indexOf(col)];

/** Signed in as `name`, with a stand-in for Google's sign-in popup (`window.__cancel` = close it). */
export async function fakeSignIn(page, name, state) {
  state.email ??= `${name}@example.test`;
  await page.addInitScript((n) => {
    if (!localStorage.getItem('t2:google'))
      localStorage.setItem('t2:google', JSON.stringify({ accessToken: 'tok', expiresAt: Date.now() + 3600e3, user: { name: n, email: `${n}@example.test`, picture: '' } }));
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: (o) => ({
            requestAccessToken: () => {
              window.__prompt = o.prompt;
              setTimeout(() => (window.__cancel ? o.error_callback({ type: 'popup_closed' }) : o.callback({ access_token: 'tok2', expires_in: 3600 })), 30);
            },
          }),
          revoke() {},
        },
      },
    };
  }, name);
  await page.route('**/oauth2/v3/userinfo', (r) => r.fulfill({ json: { name, email: state.email } }));
}

/** Two people with the app open on the same stand-in Sheet. */
export async function twoPeople() {
  const T = '2026-12-11T09:00:00+07:00';
  const tabs = {
    issues: [
      ['id', 'ticket_id', 'subject', 'raised_by', 'status', 'created_at', 'updated_at', 'last_activity_at'],
      ['i1', 'INCM-1', 'SAMPLE one', 'A', 'open', T, T, T],
    ],
    timeline: [
      ['id', 'item_id', 'created_at', 'date_precision', 'shift', 'author', 'kind', 'body', 'edited_at', 'edited_by'],
      ['n1', 'i1', T, 'exact', 'S1', 'A', 'note', 'entry old', '', ''],
    ],
    extra_notes: [['id', 'body', 'updated_at', 'updated_by'], ['ho-extra', 'start', T, 'A']],
    deploys: [
      ['id', 'ref', 'email', 'notes', 'exec_date', 'outcome', 'outcome_note', 'outcome_at', 'outcome_by', 'created_at', 'created_by', 'updated_at'],
      ['d1', 'CRQ1', 'Mail', 'note', '2026-12-12', '', '', '', '', T, 'A', T],
    ],
  };
  const st = { lose: false };
  const user = async (name) => {
    const p = await newPage({ viewport: { width: 1280, height: 760 } });
    watchErrors(p);
    Object.defineProperty(p, 'lose', { get: () => st.lose, set: (v) => (st.lose = v) });
    p.status = 200;
    await fakeSignIn(p, name, p);
    await fakeSheet(p, tabs, p);
    await p.goto(GOOGLE_URL);
    await p.waitForSelector('.sidebar');
    p.go = async (h) => {
      await p.evaluate((x) => (location.hash = x), h);
      await p.waitForTimeout(300);
    };
    p.n = (s) => p.locator(s).count();
    return p;
  };
  const A = await user('Ann');
  const B = await user('Ben');
  return { A, B, tabs, st, cell: (tab, id, col) => cellOf(tabs, tab, id, col) };
}
