import type { ReactNode } from 'react';
import { useApp } from '../context';
import { notifySupported } from '../lib/notify';
import { isDeployClosed } from '../lib/selectors';
import type { ThemePref } from '../lib/theme';
import Avatar from './Avatar';
import { IconDashboard, IconDeploy, IconList, IconLogOut, IconMonitor, IconMoon, IconNote, IconSun, IconUsers } from './Icons';

export type Page = 'dashboard' | 'work-items' | 'deploys' | 'schedule' | 'notes';

export const PAGES: { id: Page; label: string; short?: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <IconDashboard /> },
  { id: 'work-items', label: 'Work items', icon: <IconList /> },
  { id: 'deploys', label: 'Support deploy', short: 'Deploy', icon: <IconDeploy /> },
  { id: 'schedule', label: 'Team schedule', short: 'Schedule', icon: <IconUsers /> },
  { id: 'notes', label: 'Notes', icon: <IconNote /> },
];

interface Props {
  page: Page | 'import';
  theme: ThemePref;
  onTheme: (t: ThemePref) => void;
  notify: boolean;
  onNotify: (on: boolean) => void;
}

export default function Sidebar({ page, theme, onTheme, notify, onNotify }: Props) {
  const { me, user, signOut, db } = useApp();
  const open = db.items.filter((i) => i.status === 'open').length;
  const deploys = db.deploys.filter((d) => !isDeployClosed(d)).length;

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <span className="logo">T2</span>
        <div>
          <div className="sb-title">T2 Trail</div>
          <div className="sb-sub">L2 Application Support</div>
        </div>
      </div>

      <nav className="sb-nav">
        {PAGES.map((p) => (
          <a key={p.id} href={`#${p.id}`} className={`sb-link ${page === p.id ? 'on' : ''}`}>
            {p.icon}
            <span className="sb-long">{p.label}</span>
            <span className="sb-short">{p.short ?? p.label}</span>
            {p.id === 'work-items' && open > 0 && <span className="sb-count">{open}</span>}
            {p.id === 'deploys' && deploys > 0 && <span className="sb-count">{deploys}</span>}
          </a>
        ))}
      </nav>

      <div className="sb-bottom">
        {notifySupported && (
          <div className="sb-appearance sb-notify" title="Browser notification when a reminder is due, while this app is open in a tab">
            <span className="sb-section">Notifications</span>
            <div className="theme-seg" role="radiogroup" aria-label="Notifications">
              {[false, true].map((on) => (
                <button key={String(on)} role="radio" aria-checked={notify === on} className={notify === on ? 'on' : ''} onClick={() => onNotify(on)}>
                  {on ? 'On' : 'Off'}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="sb-appearance">
          <span className="sb-section">Appearance</span>
          <div className="theme-seg" role="radiogroup" aria-label="Theme">
            {(
              [
                ['light', <IconSun size={14} />, 'Light'],
                ['dark', <IconMoon size={14} />, 'Dark'],
                ['system', <IconMonitor size={14} />, 'Auto'],
              ] as [ThemePref, ReactNode, string][]
            ).map(([t, icon, label]) => (
              <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? 'on' : ''} onClick={() => onTheme(t)} title={label}>
                {icon}
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="sb-user-row">
          <div className="sb-user" title={user?.email}>
            {user?.picture ? <img className="avatar-img" src={user.picture} alt="" width={36} height={36} referrerPolicy="no-referrer" /> : <Avatar name={me} size={36} />}
            <div className="sb-user-text">
              <div className="sb-user-name" title={me}>
                {me}
              </div>
              <div className="sb-user-role">
                {user?.email ? (
                  <>
                    {user.email.split('@')[0]}
                    <wbr />@{user.email.split('@').slice(1).join('@')}
                  </>
                ) : (
                  'Local demo'
                )}
              </div>
            </div>
          </div>
          {user && (
            <button className="sb-logout" onClick={signOut} title="Sign out" aria-label="Sign out">
              <IconLogOut size={18} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
