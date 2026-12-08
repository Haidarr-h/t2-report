import { createContext, useContext } from 'react';
import type { ShiftInfo } from './lib/shift';
import type { Backend } from './lib/storage';
import type { DB } from './lib/types';

export interface Ctx {
  db: DB;
  backend: Backend;
  me: string;
  now: number;
  shift: ShiftInfo;
  mutate: (fn: (db: DB) => void) => Promise<void>;
  reload: () => Promise<void>;
  toast: (msg: string) => void;
}

export const AppCtx = createContext<Ctx | null>(null);

export function useApp(): Ctx {
  const c = useContext(AppCtx);
  if (!c) throw new Error('useApp outside provider');
  return c;
}
