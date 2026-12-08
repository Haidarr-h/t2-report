// Storage: a folder of CSV files (File System Access API, Chrome/Edge),
// or localStorage as a single-device fallback.
//
// Every change re-reads the files from disk, applies the change, and writes back
// only the tables that changed. That way edits from teammates sharing the same
// (synced) folder are not overwritten by a stale in-memory copy.

import { parseTable, toCsv } from './csv';
import { TABLES, type DB, type Task } from './types';

export interface Backend {
  kind: 'server' | 'static' | 'folder' | 'browser';
  name: string;
  read(file: string): Promise<string | null>;
  write(file: string, text: string): Promise<void>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const folderSupported = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

export function folderBackend(dir: any): Backend {
  return {
    kind: 'folder',
    name: dir.name,
    async read(file) {
      try {
        const fh = await dir.getFileHandle(file);
        return await (await fh.getFile()).text();
      } catch (e: any) {
        if (e?.name === 'NotFoundError') return null;
        throw e;
      }
    },
    async write(file, text) {
      const fh = await dir.getFileHandle(file, { create: true });
      const w = await fh.createWritable();
      await w.write(text);
      await w.close();
    },
  };
}

/** The repo's data/ folder, served by the Vite dev/preview server (see vite.config.ts). */
export function serverBackend(dir: string): Backend {
  return {
    kind: 'server',
    name: dir,
    async read(file) {
      const res = await fetch(`/api/files/${file}`, { cache: 'no-store' });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Read ${file} failed: HTTP ${res.status}`);
      return res.text();
    },
    async write(file, text) {
      const res = await fetch(`/api/files/${file}`, { method: 'PUT', body: text, headers: { 'Content-Type': 'text/csv' } });
      if (!res.ok) throw new Error(`Write ${file} failed: HTTP ${res.status}`);
    },
  };
}

/** Returns the data folder name when the app runs on the dev/preview server, else null (static hosting). */
export async function detectServer(): Promise<string | null> {
  try {
    const res = await fetch('/api/info', { cache: 'no-store' });
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) return null;
    return ((await res.json()) as { dir: string }).dir;
  } catch {
    return null;
  }
}

/**
 * Static hosting (Netlify): data/*.csv is bundled read-only at /data/. Edits are kept in this browser.
 * When a new deploy ships different data, files this browser has NOT edited follow the new version;
 * files it has edited keep the local copy.
 */
export function staticBackend(): Backend {
  const LOCAL = (f: string) => `t2:static:local:${f}`;
  const BASE = (f: string) => `t2:static:base:${f}`;
  return {
    kind: 'static',
    name: 'data (deploy)',
    async read(file) {
      const res = await fetch(`/data/${file}`, { cache: 'no-store' });
      const bundled = res.ok ? await res.text() : '';
      const shipped = bundled.startsWith('id,') ? bundled : null;
      const local = localStorage.getItem(LOCAL(file));
      const base = localStorage.getItem(BASE(file));
      if (local !== null && local !== base) return local; // edited here: keep it
      if (shipped !== null) {
        localStorage.setItem(BASE(file), shipped);
        localStorage.setItem(LOCAL(file), shipped);
      }
      return shipped ?? local;
    },
    async write(file, text) {
      localStorage.setItem(LOCAL(file), text);
    },
  };
}

/** True when the deployed site ships bundled data (see vite.config.ts generateBundle). */
export async function detectStaticData(): Promise<boolean> {
  try {
    const res = await fetch('/data/items.csv', { cache: 'no-store' });
    return res.ok && (await res.text()).startsWith('id,');
  } catch {
    return false;
  }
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

export async function pickFolder(): Promise<any> {
  return (window as any).showDirectoryPicker({ id: 't2-report', mode: 'readwrite' });
}

export async function ensurePermission(dir: any, request: boolean): Promise<boolean> {
  const opts = { mode: 'readwrite' };
  if ((await dir.queryPermission(opts)) === 'granted') return true;
  if (!request) return false;
  return (await dir.requestPermission(opts)) === 'granted';
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ---- Remember the chosen folder handle across reloads (IndexedDB) ----

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('t2-report', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await idb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction('kv').objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

// ---- Load / mutate ----

export function emptyDB(): DB {
  return { items: [], notes: [], handovers: [], tasks: [], taskDone: [], announcements: [] };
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

export const DEFAULT_TASKS: Omit<Task, 'id'>[] = [
  { name: 'TKPI / SKPI / TPS justifikasi', cadence: 'daily', link: '', active: '1' },
  { name: 'Capacity Index justifikasi', cadence: 'weekly', link: '', active: '1' },
  { name: 'Check true/false alarm & raise email', cadence: 'shift', link: '', active: '1' },
  { name: 'Cek inbox: email baru / balasan app owner', cadence: 'shift', link: '', active: '1' },
];

/** Create missing files (with headers) and seed default recurring tasks on a fresh folder. */
export async function initStorage(b: Backend): Promise<void> {
  const tasksText = await b.read(TABLES.tasks.file);
  await mutateDB(b, (db) => {
    if (tasksText === null) {
      db.tasks = DEFAULT_TASKS.map((t) => ({ ...t, id: newId() }));
    }
  });
}

export function newId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}
