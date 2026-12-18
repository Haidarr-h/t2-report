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

/**
 * Put in the id column of a deleted row. The row stays, so row numbers never shift under someone who is saving
 * at the same moment. It isn't left blank because Google's append would then treat it as the end of the table.
 */
const DELETED = '#deleted';

const API = 'https://sheets.googleapis.com/v4/spreadsheets/';

/** Give up on a request that gets no answer. Saving again is safe: forms keep the same ids. */
const TIMEOUT_MS = 30_000;

type Table = keyof DB;
/** One value, stored as plain text (like valueInputOption=RAW). '' empties the cell. */
const cell = (v: string) => (v === '' ? {} : { userEnteredValue: { stringValue: v } });
const rowData = (values: string[]) => ({ values: values.map(cell) });

interface Loaded {
  db: DB;
  header: Record<Table, string[]>;
  rowOf: Record<Table, Map<string, number>>; // id -> 1-based sheet row
}

export function sheetsStore(spreadsheetId: string, getToken: () => string | null): Store {
  let tabsReady = false;
  /** Tab name -> the number Google knows it by. */
  const tabIds = new Map<string, number>();

  async function call<T = unknown>(path: string, init?: RequestInit): Promise<T> {
    const token = getToken();
    if (!token) throw new SheetsError(401, 'Your Google session expired. Please sign in again.');
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
    const res = await fetch(API + spreadsheetId + path, {
      ...init,
      signal: stop.signal,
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
    return (await res.json()) as T;
    } catch (e) {
      if (stop.signal.aborted) throw new Error('Google did not answer within 30 seconds. Check your connection and try again.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Make sure all tabs exist (with headers). */
  async function ensureTabs() {
    if (tabsReady) return;
    const meta = await call<{ sheets: { properties: { title: string; sheetId: number } }[] }>('?fields=sheets.properties(title,sheetId)');
    tabIds.clear();
    for (const { properties: p } of meta.sheets) tabIds.set(p.title, p.sheetId);
    const missing = Object.values(TABLES).filter((t) => !tabIds.has(t.tab));
    if (missing.length) {
      const made = await call<{ replies: { addSheet: { properties: { title: string; sheetId: number } } }[] }>(':batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((t) => ({ addSheet: { properties: { title: t.tab, gridProperties: { frozenRowCount: 1 } } } })) }),
      });
      for (const { addSheet } of made.replies) tabIds.set(addSheet.properties.title, addSheet.properties.sheetId);
      await call('/values:batchUpdate', {
        method: 'POST',
        body: JSON.stringify({ valueInputOption: 'RAW', data: missing.map((t) => ({ range: `${t.tab}!A1`, values: [t.cols] })) }),
      });
    }
    tabsReady = true;
  }

  async function loadAll(): Promise<Loaded> {
    await ensureTabs();
    const tables = Object.keys(TABLES) as Table[];
    const q = tables.map((t) => `ranges=${encodeURIComponent(TABLES[t].tab)}`).join('&');
    const res = await call<{ valueRanges: { values?: string[][] }[] }>(`/values:batchGet?${q}&majorDimension=ROWS`);

    const db = { items: [], notes: [], extras: [], deploys: [], schedule: [] } as unknown as DB;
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
        if (!o.id || o.id === DELETED) return; // blank, manually cleared or deleted row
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

      const requests: object[] = [];

      for (const t of Object.keys(TABLES) as Table[]) {
        const { tab, cols } = TABLES[t];
        // Columns the sheet doesn't have yet are added to the end of its header.
        const head = [...header[t]];
        const sheetId = tabIds.get(tab)!;
        /** `row` is 1-based, `col` 0-based. */
        const write = (row: number, col: number, values: string[]) =>
          requests.push({
            updateCells: {
              range: { sheetId, startRowIndex: row - 1, endRowIndex: row, startColumnIndex: col, endColumnIndex: col + values.length },
              rows: [rowData(values)],
              fields: 'userEnteredValue',
            },
          });
        const extra = cols.filter((c) => !head.includes(c));
        if (extra.length) {
          write(1, head.length, extra);
          head.push(...extra);
        }
        const toRow = (r: object) => head.map((h) => String((r as Record<string, unknown>)[h] ?? ''));
        const d = diffRows(before[t] as unknown as { id: string }[], db[t] as unknown as { id: string }[], cols);
        const old = new Map((before[t] as unknown as { id: string }[]).map((r) => [r.id, toRow(r)]));
        for (const r of d.updates) {
          // Only the changed cells, so a teammate saving other cells of this row right now isn't undone.
          const was = old.get(r.id)!;
          toRow(r).forEach((v, i) => v !== was[i] && cols.includes(head[i]) && write(rowOf[t].get(r.id)!, i, [v]));
        }
        for (const id of d.deletes) write(rowOf[t].get(id)!, 0, toRow({ id: DELETED }));
        if (d.appends.length) requests.push({ appendCells: { sheetId, rows: d.appends.map((r) => rowData(toRow(r))), fields: 'userEnteredValue' } });
      }

      // One request: Google applies all of it or none of it.
      if (requests.length) {
        try {
          await call(':batchUpdate', { method: 'POST', body: JSON.stringify({ requests }) });
        } catch (e) {
          tabsReady = false; // in case a tab was removed and made again
          throw e;
        }
      }
      return db;
    },
  };
}

// ---------- Apps Script Web App ----------

export const APPS_SCRIPT_URL: string = import.meta.env.VITE_APPS_SCRIPT_URL ?? '';
export const appsScriptConfigured = !!APPS_SCRIPT_URL;

export function appsScriptStore(url: string): Store {
  async function request<T = unknown>(init?: RequestInit): Promise<T> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, { ...init, signal: stop.signal });
      if (!res.ok) throw new SheetsError(res.status, `Apps Script error (HTTP ${res.status})`);
      const data = (await res.json()) as { ok?: boolean; error?: string } & T;
      if (!data.ok) throw new Error(data.error || 'Apps Script request failed');
      return data;
    } catch (e) {
      if (stop.signal.aborted) throw new Error('Apps Script did not answer within 30 seconds. Check your connection and try again.');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    kind: 'sheets',
    async load() {
      const res = await request<{ db: DB }>();
      return res.db;
    },
    async mutate(fn) {
      const db = await this.load();
      const before = structuredClone(db);
      fn(db);

      const diffs: Partial<Record<Table, TableDiff<unknown>>> = {};
      let hasChanges = false;
      for (const t of Object.keys(TABLES) as Table[]) {
        const d = diffRows(
          before[t] as unknown as { id: string }[],
          db[t] as unknown as { id: string }[],
          TABLES[t].cols,
        );
        if (d.updates.length || d.appends.length || d.deletes.length) {
          diffs[t] = d;
          hasChanges = true;
        }
      }
      if (!hasChanges) return db;

      const res = await request<{ db?: DB }>({
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'sync', diffs }),
      });
      return res.db ?? db;
    },
  };
}
