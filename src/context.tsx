import { createContext, useContext } from 'react';
import type { GoogleUser } from './lib/google';
import type { Store } from './lib/store';
import type { DB } from './lib/types';

export interface Ctx {
  db: DB;
  store: Store;
  now: number;
  /** Signed-in Google user (null in local demo mode). */
  user: GoogleUser | null;
  /** Name used as author of updates: the Google account name, or "Local user" in demo mode. */
  me: string;
  mutate: (fn: (db: DB) => void) => Promise<void>;
  /** True while a change is being written to the sheet. */
  saving: boolean;
  toast: (msg: string) => void;
  /** Why the last save failed. Shown inside the open popup. */
  saveError: string;
  clearSaveError: () => void;
  signOut: () => void;
  /** Global search (top bar). */
  q: string;
  setQ: (q: string) => void;
  openIssue: (id: string) => void;
  newIssue: () => void;
  /** The Notes page reports unsaved text here. */
  setNotesDirty: (dirty: boolean) => void;
}

export const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}
