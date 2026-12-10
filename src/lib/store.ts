// Where the data lives. The app talks to a Store; it doesn't care whether that's the Google Sheet or
// this browser's local storage (used only when Google isn't configured, e.g. a quick local demo).

import { browserBackend, initStorage, loadDB, mutateDB } from './storage';
import { TABLES, type DB } from './types';

export interface Store {
  kind: 'sheets' | 'local';
  load(): Promise<DB>;
  /** Re-read the latest data, apply `fn`, and save only what changed. Returns the new state. */
  mutate(fn: (db: DB) => void): Promise<DB>;
}

export function localStore(): Store {
  const b = browserBackend();
  let ready: Promise<void> | null = null;
  const init = () => (ready ??= initStorage(b));
  return {
    kind: 'local',
    async load() {
      await init();
      return (await loadDB(b)).db;
    },
    async mutate(fn) {
      await init();
      return mutateDB(b, fn);
    },
  };
}

// ---------- Row diff (shared by the sheet store, unit-tested) ----------

export interface TableDiff<T> {
  updates: T[];
  appends: T[];
  deletes: string[]; // ids
}

/** What changed between two versions of a table, matched by `id`. */
export function diffRows<T extends { id: string }>(before: T[], after: T[], cols: readonly string[]): TableDiff<T> {
  const key = (r: T) => cols.map((c) => String((r as Record<string, unknown>)[c] ?? '')).join('\u0001');
  const prev = new Map(before.map((r) => [r.id, key(r)]));
  const nextIds = new Set(after.map((r) => r.id));
  return {
    updates: after.filter((r) => prev.has(r.id) && prev.get(r.id) !== key(r)),
    appends: after.filter((r) => !prev.has(r.id)),
    deletes: before.filter((r) => !nextIds.has(r.id)).map((r) => r.id),
  };
}

// ---------- Google Sheet ----------

export class SheetsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

type Table = keyof DB;
interface Loaded {
  db: DB;
  header: Record<Table, string[]>;
  rowOf: Record<Table, Map<string, number>>; // id -> 1-based sheet row
}

export function sheetsStore(spreadsheetId: string, getToken: () => string | null): Store {
  let sheetIds: Record<string, number> | null = null;

  async function call<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const token = getToken();
    if (!token) throw new SheetsError(401, 'Your Google session expired. Please sign in again.');
    const res = await fetch(API + spreadsheetId + path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
      let msg = `Google Sheets error (HTTP ${res.status})`;
      try {
        msg = (await res.json())?.error?.message || msg;
      } catch {
        /* keep default */
      }
      if (res.status === 401) msg = 'Your Google session expired. Please sign in again.';
      if (res.status === 403 || res.status === 404)
        msg = "Your Google account doesn't have access to the T2 Report sheet. Ask the sheet owner to share it with you.";
      throw new SheetsError(res.status, msg);
    }
    return res.json() as Promise<T>;
  }

  /** Make sure all tabs exist (with headers) and remember their numeric sheet ids. */
  async function ensureTabs() {
    if (sheetIds) return;
    const meta = await call<{ sheets: { properties: { sheetId: number; title: string } }[] }>(
      '?fields=sheets.properties(sheetId,title)',
    );
    const ids: Record<string, number> = Object.fromEntries(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
    const missing = Object.values(TABLES).filter((t) => !(t.tab in ids));
    if (missing.length) {
      const res = await call<{ replies: { addSheet: { properties: { sheetId: number; title: string } } }[] }>(':batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((t) => ({ addSheet: { properties: { title: t.tab, gridProperties: { frozenRowCount: 1 } } } })) }),
      });
      for (const r of res.replies) ids[r.addSheet.properties.title] = r.addSheet.properties.sheetId;
      await call('/values:batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'RAW', data: missing.map((t) => ({ range: `${t.tab}!A1`, values: [t.cols] })) }),
      });
    }
    sheetIds = ids;
  }

  async function loadAll(): Promise<Loaded> {
    await ensureTabs();
    const tables = Object.keys(TABLES) as Table[];
    const q = tables.map((t) => `ranges=${encodeURIComponent(TABLES[t].tab)}`).join('&');
    const res = await call<{ valueRanges: { values?: string[][] }[] }>(`/values:batchGet?${q}&majorDimension=ROWS`);

    const db = { items: [], notes: [], extras: [], deploys: [] } as unknown as DB;
    const header = {} as Loaded['header'];
    const rowOf = {} as Loaded['rowOf'];
    tables.forEach((t, i) => {
      const [head = [], ...rows] = res.valueRanges[i].values ?? [];
      header[t] = head.map(String);
      rowOf[t] = new Map();
      const list: Record<string, string>[] = [];
      rows.forEach((r, idx) => {
        const o: Record<string, string> = {};
        for (const c of TABLES[t].cols) {
          const at = header[t].indexOf(c);
          o[c] = at >= 0 && r[at] != null ? String(r[at]) : '';
        }
        if (!o.id) return; // blank / manually cleared row
        rowOf[t].set(o.id, idx + 2);
        list.push(o);
      });
      (db[t] as unknown[]) = list;
    });
    return { db, header, rowOf };
  }

  return {
    kind: 'sheets',
    async load() {
      return (await loadAll()).db;
    },
    async mutate(fn) {
      const { db, header, rowOf } = await loadAll();
      const before = structuredClone(db);
      fn(db);

      const valueUpdates: { range: string; values: string[][] }[] = [];
      const deletes: { sheetId: number; row: number }[] = [];
      const appends: { tab: string; values: string[][] }[] = [];

      for (const t of Object.keys(TABLES) as Table[]) {
        const { tab, cols } = TABLES[t];
        // Columns the sheet doesn't have yet are added to the end of its header.
        const head = [...header[t]];
        const extra = cols.filter((c) => !head.includes(c));
        if (extra.length || !head.length) {
          head.push(...extra);
          valueUpdates.push({ range: `${tab}!A1`, values: [head] });
        }
        const toRow = (r: object) => head.map((h) => String((r as Record<string, unknown>)[h] ?? ''));
        const d = diffRows(before[t] as unknown as { id: string }[], db[t] as unknown as { id: string }[], cols);
        for (const r of d.updates) valueUpdates.push({ range: `${tab}!A${rowOf[t].get(r.id)}`, values: [toRow(r)] });
        for (const id of d.deletes) deletes.push({ sheetId: sheetIds![tab], row: rowOf[t].get(id)! });
        if (d.appends.length) appends.push({ tab, values: d.appends.map(toRow) });
      }

      // 1. edit rows in place, 2. delete rows bottom-up (so row numbers stay valid), 3. append new rows.
      if (valueUpdates.length)
        await call('/values:batchUpdate', { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: valueUpdates }) });
      if (deletes.length)
        await call(':batchUpdate', {
          method: 'POST',
          body: JSON.stringify({
            requests: deletes
              .sort((a, b) => b.row - a.row)
              .map((x) => ({ deleteDimension: { range: { sheetId: x.sheetId, dimension: 'ROWS', startIndex: x.row - 1, endIndex: x.row } } })),
          }),
        });
      for (const a of appends)
        await call(`/values/${encodeURIComponent(a.tab)}!A1:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
          method: 'POST',
          body: JSON.stringify({ values: a.values }),
        });
      return db;
    },
  };
}
