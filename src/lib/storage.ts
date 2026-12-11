// CSV-text storage in localStorage (local demo mode when Google isn't configured) plus the
// read → apply → write-changed-tables helper. The Google Sheet store lives in store.ts.

import { parseTable, toCsv } from './csv';
import { TABLES, type DB } from './types';

export interface Backend {
  kind: 'browser';
  name: string;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
}

export function browserBackend(): Backend {
  return {
    kind: 'browser',
    name: 'this browser',
    async read(file) {
      return localStorage.getItem(`t2:file:${file}`);
    },
    async write(file, text) {
      localStorage.setItem(`t2:file:${file}`, text);
    },
  };
}

// ---- Load / mutate ----

export function emptyDB(): DB {
  return { items: [], notes: [], extras: [], deploys: [], schedule: [] };
}

type Raw = Record<string, string | null>;

export async function loadDB(b: Backend): Promise<{ db: DB; raw: Raw }> {
  const db = emptyDB();
  const raw: Raw = {};
  for (const key of Object.keys(TABLES) as (keyof DB)[]) {
    const { file, cols } = TABLES[key];
    const text = await b.read(file);
    raw[file] = text;
    (db[key] as unknown[]) = text ? parseTable(text, cols) : [];
  }
  return { db, raw };
}

export async function mutateDB(b: Backend, fn: (db: DB) => void): Promise<DB> {
  const { db, raw } = await loadDB(b);
  fn(db);
  for (const key of Object.keys(TABLES) as (keyof DB)[]) {
    const { file, cols } = TABLES[key];
    const text = toCsv(cols, db[key]);
    if (text !== raw[file]) await b.write(file, text);
  }
  return db;
}

/** Create any missing CSV files (header only). */
export async function initStorage(b: Backend): Promise<void> {
  await mutateDB(b, () => {});
}

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}
