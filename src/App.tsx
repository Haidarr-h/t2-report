import { useCallback, useEffect, useState } from 'react';
import { AppCtx, type Ctx } from './context';
import { browserBackend, detectServer, detectStaticData, emptyDB, initStorage, loadDB, mutateDB, serverBackend, staticBackend, type Backend } from './lib/storage';
import { getTheme, setTheme, type ThemePref } from './lib/theme';
import type { DB } from './lib/types';
import Board from './components/Board';

const POLL_MS = 20_000;

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [db, setDb] = useState<DB>(emptyDB());
  const [now, setNow] = useState(Date.now());
  const [me, setMe] = useState(() => localStorage.getItem('t2:me') ?? '');
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [theme, setThemeState] = useState<ThemePref>(getTheme);

  const connect = useCallback(async (b: Backend) => {
    await initStorage(b);
    setDb((await loadDB(b)).db);
    setBackend(b);
  }, []);

  // Open the data automatically: the repo's data/ via the dev server, else the data bundled in the
  // deploy, else (no data anywhere) this browser's own storage.
  useEffect(() => {
    (async () => {
      const dir = await detectServer();
      if (dir) return connect(serverBackend(dir));
      if (await detectStaticData()) return connect(staticBackend());
      return connect(browserBackend());
    })().catch((e) => setError(`Could not load data: ${String(e)}`));
  }, [connect]);

  const reload = useCallback(async () => {
    if (!backend) return;
    try {
      setDb((await loadDB(backend)).db);
    } catch (e) {
      setError(`Could not read data: ${String(e)}`);
    }
  }, [backend]);

  const mutate = useCallback(
    async (fn: (db: DB) => void) => {
      if (!backend) return;
      try {
        setDb(await mutateDB(backend, fn));
        setError('');
      } catch (e) {
        setError(`Could not save: ${String(e)}`);
        throw e;
      }
    },
    [backend],
  );

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    if (!backend) return () => clearInterval(clock);
    const poll = setInterval(reload, POLL_MS);
    window.addEventListener('focus', reload);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
      window.removeEventListener('focus', reload);
    };
  }, [backend, reload]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2500);
  }, []);

  const rememberMe = useCallback((name: string) => {
    const n = name.trim();
    if (!n) return;
    setMe(n);
    try {
      localStorage.setItem('t2:me', n);
    } catch {
      /* ignore */
    }
  }, []);

  if (!backend) return <div className="loading muted">{error || 'Memuat data…'}</div>;

  const ctx: Ctx = { db, backend, now, me, rememberMe, mutate, toast };

  return (
    <AppCtx.Provider value={ctx}>
      <header className="topbar">
        <div className="brand">T2 Issues</div>
        <div className="spacer" />
        <select
          className="theme-select"
          value={theme}
          onChange={(e) => {
            const t = e.target.value as ThemePref;
            setTheme(t);
            setThemeState(t);
          }}
          aria-label="Theme"
        >
          <option value="system">🖥 System</option>
          <option value="light">☀️ Light</option>
          <option value="dark">🌙 Dark</option>
        </select>
      </header>

      {error && <div className="banner error">{error}</div>}

      <main className="page">
        <Board />
      </main>
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}
