import { createContext, useContext } from 'react';
import type { Backend } from './lib/storage';
import type { DB } from './lib/types';

export interface Ctx {
  db: DB;
  backend: Backend;
  now: number;
  /** Last name typed in a "raised by" / "updated by" field, used to prefill the next one. */
  me: string;
  rememberMe: (name: string) => void;
  mutate: (fn: (db: DB) => void) => Promise<void>;
  toast: (msg: string) => void;
  /** Global search (top bar). */
  q: string;
  setQ: (q: string) => void;
  openIssue: (id: string) => void;
  newIssue: () => void;
}

export const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}
