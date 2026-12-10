import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppCtx, type Ctx } from './context';
import { accessToken, googleConfigured, lastUser, SHEET_ID, signOut, type GoogleUser } from './lib/google';
import { localStore, sheetsStore, SheetsError, type Store } from './lib/store';
import { getTheme, setTheme, type ThemePref } from './lib/theme';
import type { DB } from './lib/types';
import Sidebar, { PAGES, type Page } from './components/Sidebar';
import Dashboard from './components/Dashboard';
import WorkItems, { type View } from './components/WorkItems';
import IssueDrawer from './components/IssueDrawer';
import ExportDialog from './components/ExportDialog';
import IssueForm from './components/IssueForm';
import ImportCsv from './components/ImportCsv';
import Notes from './components/Notes';
import Deploys from './components/Deploys';
import SignIn from './components/SignIn';
import { IconPlus, IconSearch, IconDownload, IconRefresh } from './components/Icons';

const POLL_MS = 20_000;
const VIEWS: View[] = ['open', 'pending', 'stale', 'ack', 'mine', 'closed', 'all'];
type Route = { page: Page | 'import'; view: View };

/** #dashboard | #work-items | #work-items/<view> | #deploys | #notes | #import */
function readRoute(): Route {
  const [p, v] = location.hash.slice(1).split('/');
  const page = p === 'work-items' ? 'work-items' : p === 'notes' ? 'notes' : p === 'deploys' ? 'deploys' : p === 'import' ? 'import' : 'dashboard';
  const view = (VIEWS as string[]).includes(v) ? (v as View) : 'open';
  return { page, view };
}

type Auth = { state: 'signed-in'; user: GoogleUser | null } | { state: 'signed-out'; expired: boolean; error?: string };

function initialAuth(): Auth {
  if (!googleConfigured) return { state: 'signed-in', user: null }; // local demo mode
  const u = lastUser();
  return u && accessToken() ? { state: 'signed-in', user: u } : { state: 'signed-out', expired: !!u };
}

export default function App() {
  const [auth, setAuth] = useState<Auth>(initialAuth);
  const [db, setDb] = useState<DB | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [theme, setThemeState] = useState<ThemePref>(getTheme);
  const [route, setRoute] = useState(readRoute);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pending, setPending] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  const signedIn = auth.state === 'signed-in';
  const user = signedIn ? auth.user : null;
  const store: Store = useMemo(() => (googleConfigured ? sheetsStore(SHEET_ID, accessToken) : localStore()), []);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /** Session expired / no access → back to the sign-in screen (data in the sheet is untouched). */
  const handleError = useCallback((e: unknown, what: string) => {
    if (e instanceof SheetsError && e.status === 401) return setAuth({ state: 'signed-out', expired: true });
    if (e instanceof SheetsError && (e.status === 403 || e.status === 404)) return setAuth({ state: 'signed-out', expired: false, error: e.message });
    setError(`${what}: ${(e as Error).message ?? String(e)}`);
  }, []);

  const reload = useCallback(async () => {
    if (!signedIn) return;
    if (googleConfigured && !accessToken()) return setAuth({ state: 'signed-out', expired: true });
    try {
      setDb(await store.load());
      setError('');
    } catch (e) {
      handleError(e, 'Could not load data');
    }
  }, [signedIn, store, handleError]);

  useEffect(() => {
    reload();
  }, [reload]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    if (!signedIn) return () => clearInterval(clock);
    const poll = setInterval(() => document.visibilityState === 'visible' && reload(), POLL_MS);
    window.addEventListener('focus', reload);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
      window.removeEventListener('focus', reload);
    };
  }, [signedIn, reload]);

  const mutate = useCallback(
    async (fn: (db: DB) => void) => {
      setPending((n) => n + 1);
      try {
        setDb(await store.mutate(fn));
        setError('');
      } catch (e) {
        handleError(e, 'Could not save');
        throw e;
      } finally {
        setPending((n) => n - 1);
      }
    },
    [store, handleError],
  );

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2500);
  }, []);

  const doSignOut = useCallback(() => {
    signOut();
    setDb(null);
    setAuth({ state: 'signed-out', expired: false });
  }, []);

  if (auth.state === 'signed-out') {
    return (
      <SignIn
        expired={auth.expired}
        error={auth.error}
        onSwitchAccount={doSignOut}
        onSignedIn={(u) => {
          setError('');
          setAuth({ state: 'signed-in', user: u });
        }}
      />
    );
  }
  if (!db) return <div className="loading muted">{error || 'Loading data…'}</div>;

  const ctx: Ctx = {
    db,
    store,
    now,
    user,
    me: user?.name ?? 'Local user',
    mutate,
    saving: pending > 0,
    toast,
    signOut: doSignOut,
    q,
    setQ,
    openIssue: setOpenId,
    newIssue: () => setCreating(true),
  };
  const pageLabel = route.page === 'import' ? 'Import' : PAGES.find((p) => p.id === route.page)!.label;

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
            {route.page !== 'import' && (
              <button
                className={`big refresh-btn ${refreshing ? 'spinning' : ''}`}
                onClick={refresh}
                disabled={refreshing}
                title="Refresh data from the Google Sheet"
                aria-label="Refresh"
              >
                <IconRefresh size={18} />
              </button>
            )}
            <button className="big" onClick={() => setExporting(true)}>
              <IconDownload size={18} />
              <span>Export HO</span>
            </button>
            <button className="primary big" onClick={() => setCreating(true)}>
              <IconPlus size={18} />
              <span>New issue</span>
            </button>
          </header>

          {!googleConfigured && (
            <div className="banner warn page-banner">Local demo mode: Google sign-in isn't configured, so data is saved in this browser only.</div>
          )}
          {error && <div className="banner error">{error}</div>}

          <main className="content">
            {route.page === 'dashboard' && <Dashboard />}
            {route.page === 'work-items' && <WorkItems view={route.view} />}
            {route.page === 'deploys' && <Deploys />}
            {route.page === 'notes' && <Notes />}
            {route.page === 'import' && <ImportCsv />}
          </main>
        </div>
      </div>

      {openId && <IssueDrawer key={openId} id={openId} onClose={() => setOpenId(null)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {creating && (
        <IssueForm
          onClose={(id) => {
            setCreating(false);
            if (id) setOpenId(id);
          }}
        />
      )}
      {pending > 0 ? (
        <div className="toast saving-pill" role="status" aria-live="polite">
          <span className="spinner" /> Saving to Google Sheet…
        </div>
      ) : (
        toastMsg && <div className="toast">{toastMsg}</div>
      )}
    </AppCtx.Provider>
  );
}
