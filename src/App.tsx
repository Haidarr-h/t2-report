import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppCtx, type Ctx } from './context';
import { accessToken, googleConfigured, lastUser, renewSoon, SHEET_ID, signOut, watchOtherTabs, type GoogleUser } from './lib/google';
import { APPS_SCRIPT_URL, appsScriptConfigured, appsScriptStore, localStore, sheetsStore, SheetsError, type Store } from './lib/store';
import { ConflictError, SaveStopped } from './lib/merge';
import { DuplicateError } from './lib/ops';
import { demoData } from './lib/demo';
import { notifyOn, setNotifyOn, showReminders, takeNewlyDue } from './lib/notify';
import { parseNewIssueHash, type IssuePrefill } from './lib/quickParse';
import type { Period } from './lib/selectors';
import { getTheme, setTheme, type ThemePref } from './lib/theme';
import type { DB } from './lib/types';
import Sidebar, { PAGES, type Page } from './components/Sidebar';
import Dashboard from './components/Dashboard';
import WorkItems, { type View } from './components/WorkItems';
import IssueDrawer from './components/IssueDrawer';
import ExportDialog from './components/ExportDialog';
import IssueForm from './components/IssueForm';
import ImportCsv from './components/ImportCsv';
import { ConfirmDialog, DiscardDialog, popupOpen } from './components/Modal';
import Notes from './components/Notes';
import Deploys from './components/Deploys';
import Schedule from './components/Schedule';
import SessionBar from './components/SessionBar';
import SignIn from './components/SignIn';
import { IconPlus, IconSearch, IconDownload, IconRefresh } from './components/Icons';

const POLL_MS = 20_000;
const VIEWS: View[] = ['open', 'pending', 'stale', 'ack', 'mine', 'closed', 'all'];
const PERIODS: Period[] = ['all', 'this-month', 'last-month'];
type Route = { page: Page | 'import'; view: View; period: Period };

/** #dashboard | #work-items | #work-items/<view> | #work-items/closed/<period> | #deploys | #schedule | #notes | #import */
function readRoute(): Route {
  const [p, v, t] = location.hash.slice(1).split('?')[0].split('/');
  const page = p === 'work-items' ? 'work-items' : p === 'notes' ? 'notes' : p === 'deploys' ? 'deploys' : p === 'schedule' ? 'schedule' : p === 'import' ? 'import' : 'dashboard';
  const view = (VIEWS as string[]).includes(v) ? (v as View) : 'open';
  const period = (PERIODS as string[]).includes(t) ? (t as Period) : 'all';
  return { page, view, period };
}

type Auth = { state: 'signed-in'; user: GoogleUser | null } | { state: 'signed-out'; expired: boolean; error?: string };

const useGoogleOAuth = googleConfigured && !appsScriptConfigured;

function initialAuth(): Auth {
  if (!useGoogleOAuth) return { state: 'signed-in', user: null }; // apps-script or local demo mode
  const u = lastUser();
  return u && accessToken() ? { state: 'signed-in', user: u } : { state: 'signed-out', expired: !!u };
}

export default function App() {
  const [auth, setAuth] = useState<Auth>(initialAuth);
  const [db, setDb] = useState<DB | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [saveError, setSaveError] = useState('');
  const clearSaveError = useCallback(() => setSaveError(''), []);
  const [theme, setThemeState] = useState<ThemePref>(getTheme);
  const [route, setRoute] = useState(readRoute);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<IssuePrefill | null>(() => parseNewIssueHash(location.hash));
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [pending, setPending] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [focusSearch, setFocusSearch] = useState(false);
  /** The Notes page has unsaved text. `leave` = what to do once the user agrees to discard it. */
  const notesDirty = useRef(false);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const setNotesDirty = useCallback((d: boolean) => void (notesDirty.current = d), []);
  /** The Google session ran out while working: show a bar, keep the page (and anything typed) as it is. */
  const [expired, setExpired] = useState(false);
  const loaded = useRef(false);
  loaded.current = db !== null;
  const expire = useCallback(() => (loaded.current ? setExpired(true) : setAuth({ state: 'signed-out', expired: true })), []);
  const [notify, setNotify] = useState(notifyOn);
  const onSearchFocused = useCallback(() => setFocusSearch(false), []);

  const signedIn = auth.state === 'signed-in';
  const user = signedIn ? auth.user : null;
  const store: Store = useMemo(
    () => (appsScriptConfigured ? appsScriptStore(APPS_SCRIPT_URL) : googleConfigured ? sheetsStore(SHEET_ID, accessToken) : localStore()),
    [],
  );

  useEffect(() => {
    const onHash = () => {
      const pre = parseNewIssueHash(location.hash);
      if (pre) {
        setPrefill(pre);
        setCreating(true);
        history.replaceState(null, '', '#work-items');
        setRoute(readRoute());
        return;
      }
      const next = readRoute();
      if (notesDirty.current && next.page !== 'notes') {
        const target = location.hash;
        history.replaceState(null, '', '#notes');
        setLeave(() => () => {
          notesDirty.current = false;
          location.hash = target;
        });
        return;
      }
      setRoute(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Open prefilled New Issue modal once signed in and data is loaded.
  useEffect(() => {
    if (!signedIn || !db || !prefill) return;
    setCreating(true);
    if (parseNewIssueHash(location.hash)) history.replaceState(null, '', '#work-items');
    setRoute(readRoute());
  }, [signedIn, db, prefill]);

  /** Session expired → sign-in bar. No access → the sign-in screen, or only a message when already working (so nothing typed is lost). */
  const handleError = useCallback((e: unknown, what: string) => {
    if (e instanceof SheetsError && e.status === 401) return expire();
    if (e instanceof SheetsError && (e.status === 403 || e.status === 404) && !loaded.current) return setAuth({ state: 'signed-out', expired: false, error: e.message });
    setError(`${what}: ${(e as Error).message ?? String(e)}`);
  }, [expire]);

  /** Which answers are newest: a refresh that started before a save (or after a newer refresh) must not replace it. */
  const order = useRef({ loads: 0, shown: 0, saved: 0, saving: 0, overlap: false });

  const reload = useCallback(async () => {
    if (!signedIn) return;
    if (useGoogleOAuth && !accessToken()) return expire();
    const o = order.current;
    const no = ++o.loads;
    const saved = o.saved;
    try {
      const fresh = await store.load();
      if (saved === o.saved && no > o.shown) {
        o.shown = no;
        setDb(fresh);
      }
      setError('');
      setExpired(false);
    } catch (e) {
      handleError(e, 'Could not load data');
    }
  }, [signedIn, store, handleError, expire]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Demo mode while developing: start with sample data instead of an empty app.
  useEffect(() => {
    if (appsScriptConfigured || googleConfigured || !import.meta.env.DEV || !db || db.items.length || db.deploys.length || db.extras.length) return;
    store.mutate((d) => void Object.assign(d, demoData('Local user'))).then(setDb);
  }, [db, store]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  }, [reload]);

  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    if (!signedIn) return () => clearInterval(clock);
    const poll = setInterval(() => (document.visibilityState === 'visible' || notify) && reload(), POLL_MS);
    window.addEventListener('focus', reload);
    return () => {
      clearInterval(clock);
      clearInterval(poll);
      window.removeEventListener('focus', reload);
    };
  }, [signedIn, reload, notify]);

  // Signed in again in another tab: this one can go on too.
  useEffect(() => {
    if (!useGoogleOAuth) return;
    return watchOtherTabs((u) => {
      if (loaded.current) {
        setExpired(false);
        reload();
      } else setAuth((a) => (a.state === 'signed-out' && a.expired ? { state: 'signed-in', user: u } : a));
    });
  }, [reload]);

  // Renew the Google token shortly before it expires. Only on a click (never while typing), because it opens a popup.
  useEffect(() => {
    if (!signedIn || !useGoogleOAuth) return;
    const renew = (e: MouseEvent) => {
      if ((e.target as Element).closest('input, textarea, select, label')) return; // about to type or pick something
      renewSoon().then((ok) => ok && setExpired(false));
    };
    window.addEventListener('click', renew);
    return () => window.removeEventListener('click', renew);
  }, [signedIn]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2500);
  }, []);

  const mutate = useCallback(
    async (fn: (db: DB) => void) => {
      const o = order.current;
      if (++o.saving > 1) o.overlap = true;
      setPending((n) => n + 1);
      setSaveError('');
      try {
        const fresh = await store.mutate(fn);
        o.saved++;
        setDb(fresh);
        setError('');
      } catch (e) {
        // Nothing was written: the popup that saved asks what to do, or a message says why.
        if (e instanceof SaveStopped) {
          reload();
          if (!(e instanceof ConflictError || e instanceof DuplicateError)) toast(e.message);
        } else {
          handleError(e, 'Could not save');
          if (!(e instanceof SheetsError && e.status === 401)) setSaveError((e as Error).message ?? String(e));
        }
        throw e;
      } finally {
        setPending((n) => n - 1);
        if (--o.saving === 0 && o.overlap) {
          o.overlap = false; // two saves at once: one's answer may not have the other's change
          reload();
        }
      }
    },
    [store, handleError, reload, toast],
  );

  // Browser notification for every reminder that became due.
  useEffect(() => {
    if (!notify || !db) return;
    showReminders(
      takeNewlyDue(db.items, now),
      (i) => (popupOpen() ? toast(`Reminder: ${i.ticket_id || i.subject}. Close this popup first, then open it.`) : setOpenId(i.id)),
      () => (location.hash = 'work-items/stale'),
    );
  }, [notify, db, now, toast]);

  const doSignOut = useCallback(() => {
    signOut();
    setExpired(false);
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
  if (!db)
    return (
      <div className="loading muted" style={{ textAlign: 'center' }}>
        {error ? (
          <div>
            <p role="alert">{error}</p>
            <div className="row" style={{ justifyContent: 'center' }}>
              <button className="primary" onClick={refresh} disabled={refreshing}>
                {refreshing ? 'Loading…' : 'Try again'}
              </button>
              {useGoogleOAuth && (
                <button className="ghost" onClick={doSignOut}>
                  Sign out
                </button>
              )}
            </div>
          </div>
        ) : (
          'Loading data…'
        )}
      </div>
    );

  const ctx: Ctx = {
    db,
    store,
    now,
    user,
    me: user?.name ?? 'Local user',
    mutate,
    saving: pending > 0,
    toast,
    saveError,
    clearSaveError,
    signOut: () => (notesDirty.current ? setLeave(() => doSignOut) : doSignOut()),
    q,
    setQ,
    openIssue: setOpenId,
    newIssue: () => setCreating(true),
    setNotesDirty,
  };
  const loadSample = async () => {
    setResetting(false);
    try {
      await mutate((d) => void Object.assign(d, demoData(ctx.me)));
      toast('Sample data loaded');
    } catch {
      /* the error banner already shows it */
    }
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
          notify={notify}
          onNotify={async (on) => {
            const isOn = await setNotifyOn(on);
            setNotify(isOn);
            if (on && !isOn) toast('Notifications are blocked. Allow them for this site in the browser settings.');
          }}
        />

        <div className="main">
          <header className="topbar">
            <div className="crumbs">
              <div className="crumb-path">
                T2 <span>/</span> {pageLabel.toUpperCase()}
              </div>
            </div>
            <div className="spacer" />
            {route.page !== 'work-items' && (
              <label className="search-field top-search">
                <IconSearch size={16} />
                <input
                  value={q}
                  onChange={(e) => {
                    setQ(e.target.value);
                    setFocusSearch(true);
                    location.hash = 'work-items/all';
                  }}
                  placeholder="Search tickets…"
                />
              </label>
            )}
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

          {!appsScriptConfigured && !googleConfigured && (
            <div className="banner warn page-banner demo-banner">
              <span className="grow">Local demo mode: Google sign-in isn't configured, so data is saved in this browser only.</span>
              <button className="small" onClick={() => (db.items.length ? setResetting(true) : loadSample())}>
                Load sample data
              </button>
            </div>
          )}
          {error && <div className="banner error">{error}</div>}

          <main className="content">
            {route.page === 'dashboard' && <Dashboard />}
            {route.page === 'work-items' && <WorkItems view={route.view} period={route.period} focusSearch={focusSearch} onSearchFocused={onSearchFocused} />}
            {route.page === 'deploys' && <Deploys />}
            {route.page === 'schedule' && <Schedule />}
            {route.page === 'notes' && <Notes />}
            {route.page === 'import' && <ImportCsv />}
          </main>
        </div>
      </div>

      {expired && (
        <SessionBar
          onSignedIn={(u) => {
            setExpired(false);
            setError('');
            setAuth({ state: 'signed-in', user: u });
            reload();
          }}
        />
      )}
      {openId && <IssueDrawer key={openId} id={openId} onClose={() => setOpenId(null)} />}
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {creating && (
        <IssueForm
          initial={prefill ?? undefined}
          onClose={(id) => {
            setCreating(false);
            setPrefill(null);
            if (id) setOpenId(id);
          }}
        />
      )}
      {resetting && (
        <ConfirmDialog title="Load sample data?" action="Replace" onConfirm={loadSample} onCancel={() => setResetting(false)}>
          <p className="muted">This replaces the demo data in this browser with fresh sample data.</p>
        </ConfirmDialog>
      )}
      {leave && (
        <DiscardDialog
          onKeep={() => setLeave(null)}
          onDiscard={() => {
            setLeave(null);
            leave();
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
