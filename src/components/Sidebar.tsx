import type { ReactNode } from 'react';
import { useApp } from '../context';
import type { ThemePref } from '../lib/theme';
import Avatar from './Avatar';
import { IconDashboard, IconList, IconMonitor, IconMoon, IconSun } from './Icons';

export type Page = 'dashboard' | 'work-items';

export const PAGES: { id: Page; label: string; icon: ReactNode }[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <IconDashboard /> },
  { id: 'work-items', label: 'Work items', icon: <IconList /> },
];

interface Props {
  page: Page;
  theme: ThemePref;
  onTheme: (t: ThemePref) => void;
}

export default function Sidebar({ page, theme, onTheme }: Props) {
  const { me, rememberMe, db } = useApp();
  const open = db.items.filter((i) => i.status === 'open').length;

  return (
    <aside className="sidebar">
      <div className="sb-brand">
        <span className="logo">T2</span>
        <div>
          <div className="sb-title">T2 Report</div>
          <div className="sb-sub">L2 Application Support</div>
        </div>
      </div>

      <nav className="sb-nav">
        {PAGES.map((p) => (
          <a key={p.id} href={`#${p.id}`} className={`sb-link ${page === p.id ? 'on' : ''}`}>
            {p.icon}
            <span>{p.label}</span>
            {p.id === 'work-items' && open > 0 && <span className="sb-count">{open}</span>}
          </a>
        ))}
      </nav>

      <div className="sb-bottom">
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

        <button
          className="sb-user"
          title="Change your name"
          onClick={() => {
            const n = prompt('Your name (used for "Raised by" and timeline updates):', me);
            if (n !== null) rememberMe(n);
          }}
        >
          <Avatar name={me} size={36} />
          <div className="sb-user-text">
            <div className="sb-user-name">{me || 'Set your name'}</div>
            <div className="sb-user-role">T2 team member</div>
          </div>
        </button>
      </div>
    </aside>
  );
}
