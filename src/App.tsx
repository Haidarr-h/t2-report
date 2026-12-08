import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppCtx, type Ctx } from './context';
import { fmtShiftRange, fmtShortDate, shiftAt } from './lib/shift';
import { browserBackend, detectServer, detectStaticData, serverBackend, staticBackend, emptyDB, initStorage, loadDB, mutateDB, type Backend } from './lib/storage';
import type { DB } from './lib/types';
import { latestHandover } from './lib/selectors';
import { ackHandover } from './lib/ops';
import { fmtWib } from './lib/shift';
import { getTheme, setTheme, type ThemePref } from './lib/theme';
import NameModal from './components/NameModal';
import Board from './components/Board';
import HandoverPage from './components/HandoverPage';
import TasksPage from './components/TasksPage';
import AnnouncementsPage from './components/AnnouncementsPage';
import ImportPage from './components/ImportPage';
import DataPage from './components/DataPage';

const TABS = [
  ['board', 'Board'],
  ['handover', 'Handover'],
  ['tasks', 'Tasks'],
  ['announcements', 'Announcements'],
  ['import', 'Import'],
  ['data', 'Data'],
] as const;
type Tab = (typeof TABS)[number][0];

const POLL_MS = 20_000;
const DEFAULT_NAME = 'T2';

function readTab(): Tab {
  const h = location.hash.slice(1);
  return (TABS.find(([k]) => k === h)?.[0] ?? 'board') as Tab;
}

export default function App() {
  const [backend, setBackend] = useState<Backend | null>(null);
  const [db, setDb] = useState<DB>(emptyDB());
  const [me, setMe] = useState(() => localStorage.getItem('t2:me') || DEFAULT_NAME);
  const [editingName, setEditingName] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<Tab>(readTab);
  const [error, setError] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [theme, setThemeState] = useState<ThemePref>(getTheme);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    const onHash = () => setTab(readTab());
    window.addEventListener('hashchange', onHash);
    return () => {
      clearInterval(t);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const connect = useCallback(async (b: Backend) => {
    await initStorage(b);
    setDb((await loadDB(b)).db);
    setBackend(b);
    setError('');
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
    if (!backend) return;
    const t = setInterval(reload, POLL_MS);
    const onFocus = () => reload();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [backend, reload]);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 2500);
  }, []);

  const shift = useMemo(() => shiftAt(now), [now]);

  if (!backend) return <div className="loading muted">{error || 'Memuat data…'}</div>;

  const ctx: Ctx = { db, backend, me, now, shift, mutate, reload, toast };
  const last = latestHandover(db);
  const pendingAck = last && !last.acked_by && now - Date.parse(last.created_at) < 12 * 3_600_000 ? last : null;

  return (
    <AppCtx.Provider value={ctx}>
      {editingName && (
        <NameModal
          initial={me}
          onSave={(n) => {
            localStorage.setItem('t2:me', n);
            setMe(n);
            setEditingName(false);
          }}
          onCancel={() => setEditingName(false)}
        />
      )}
      <header className="topbar">
        <div className="brand">T2 Handover</div>
        <div className="shift-chip" title="Current shift (WIB)">
          <strong>{shift.code}</strong> · {fmtShortDate(shift.date)} · {fmtShiftRange(shift)}
        </div>
        <nav className="tabs">
          {TABS.map(([k, label]) => (
            <a key={k} href={`#${k}`} className={tab === k ? 'tab on' : 'tab'}>
              {label}
            </a>
          ))}
        </nav>
        <div className="spacer" />
        <select
          className="theme-select"
          value={theme}
          onChange={(e) => {
            const t = e.target.value as ThemePref;
            setTheme(t);
            setThemeState(t);
          }}
          title="Theme"
          aria-label="Theme"
        >
          <option value="system">🖥 System</option>
          <option value="light">☀️ Light</option>
          <option value="dark">🌙 Dark</option>
        </select>
        <button className="ghost small" onClick={reload} title="Re-read CSV files">
          ↻
        </button>
        <span
          className="storage"
          title={
            backend.kind === 'static'
              ? 'Data dari deploy; perubahan disimpan di browser ini saja'
              : backend.kind === 'browser'
                ? 'Browser storage (this device only)'
                : 'CSV folder'
          }
        >
          {backend.kind === 'static' ? '🌐 deploy + browser' : backend.kind === 'browser' ? '💾 browser' : `📁 ${backend.name}`}
        </span>
        <button className="ghost small me" onClick={() => setEditingName(true)} title="Change name">
          {me}
        </button>
      </header>

      {error && <div className="banner error">{error}</div>}
      {pendingAck && (
        <div className="banner warn">
          <span>
            Handover <strong>S{pendingAck.shift_no}</strong> dari <strong>{pendingAck.author}</strong> ({fmtWib(pendingAck.created_at)}) belum di-acknowledge.
          </span>
          <a href="#handover" className="link">Lihat</a>
          <button
            className="small"
            onClick={() => mutate((d) => ackHandover(d, pendingAck.id, me)).then(() => toast('Handover acknowledged'))}
          >
            Acknowledge sebagai {me}
          </button>
        </div>
      )}

      <main className="page">
        {tab === 'board' && <Board />}
        {tab === 'handover' && <HandoverPage />}
        {tab === 'tasks' && <TasksPage />}
        {tab === 'announcements' && <AnnouncementsPage />}
        {tab === 'import' && <ImportPage />}
        {tab === 'data' && <DataPage />}
      </main>
      {toastMsg && <div className="toast">{toastMsg}</div>}
    </AppCtx.Provider>
  );
}
