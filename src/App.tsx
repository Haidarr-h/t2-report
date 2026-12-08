import { useCallback, useEffect, useState } from 'react';
import { AppCtx, type Ctx } from './context';
import { browserBackend, detectServer, detectStaticData, emptyDB, initStorage, loadDB, mutateDB, serverBackend, staticBackend, type Backend } from './lib/storage';
import { getTheme, setTheme, type ThemePref } from './lib/theme';
import type { DB } from './lib/types';
import Sidebar, { PAGES, type Page } from './components/Sidebar';
import Dashboard from './components/Dashboard';
import WorkItems, { type View } from './components/WorkItems';
import IssueDrawer from './components/IssueDrawer';
import IssueForm from './components/IssueForm';
import { IconPlus, IconSearch } from './components/Icons';

const POLL_MS = 20_000;
const VIEWS: View[] = ['open', 'stale', 'mine', 'closed', 'all'];

/** #dashboard | #work-items | #work-items/<view> */
function readRoute(): { page: Page; view: View } {
  const [p, v] = location.hash.slice(1).split('/');
  const page: Page = p === 'work-items' ? 'work-items' : 'dashboard';
  const view = (VIEWS as string[]).includes(v) ? (v as View) : 'open';
  return { page, view };
}

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [db, setDb] = useState<DB>(emptyDB());
  const [now, setNow] = useState(Date.now());
  const [me, setMe] = useState(() => localStorage.getItem('t2:me') ?? '');
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [theme, setThemeState] = useState<ThemePref>(getTheme);
  const [route, setRoute] = useState(readRoute);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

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

  if (!backend) return <div className="loading muted">{error || 'Loading data…'}</div>;

  const ctx: Ctx = {
    db,
    backend,
    now,
    me,
    rememberMe,
    mutate,
    toast,
    q,
    setQ,
    openIssue: setOpenId,
    newIssue: () => setCreating(true),
  };
  const pageLabel = PAGES.find((p) => p.id === route.page)!.label;

  return (
    <AppCtx.Provider value={ctx}>
      <div className="shell">
        <Sidebar
          page={route.page}
          theme={theme}
          onTheme={(t) => {
            setTheme(t);
            setThemeState(t);
          }}
        />

        <div className="main">
          <header className="topbar">
            <div className="crumbs">
              <div className="crumb-path">
                T2 <span>/</span> {pageLabel.toUpperCase()}
              </div>
              <div className="crumb-title">{pageLabel}</div>
            </div>
            <div className="spacer" />
            <label className="search-field top-search">
              <IconSearch size={16} />
              <input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  if (route.page !== 'work-items') location.hash = 'work-items/all';
                }}
                placeholder="Search tickets…"
              />
            </label>
            <button className="primary big" onClick={() => setCreating(true)}>
              <IconPlus size={18} />
              <span>New issue</span>
            </button>
          </header>

          {error && <div className="banner error">{error}</div>}

          <main className="content">{route.page === 'dashboard' ? <Dashboard /> : <WorkItems view={route.view} />}</main>
        </div>
      </div>

      {openId && <IssueDrawer key={openId} id={openId} onClose={() => setOpenId(null)} />}
      {creating && (
        <IssueForm
          onClose={(id) => {
            setCreating(false);
            if (id) setOpenId(id);
          }}
        />
      )}
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}
