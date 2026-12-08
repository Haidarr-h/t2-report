import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { isStale, lastUpdate } from '../lib/selectors';
import { ago, fmtWib } from '../lib/shift';
import IssueDrawer from './IssueDrawer';
import IssueForm from './IssueForm';

type View = 'open' | 'closed';

export default function Board() {
  const { db, now } = useApp();
  const [view, setView] = useState<View>('open');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const counts = {
    open: db.items.filter((i) => i.status === 'open').length,
    closed: db.items.filter((i) => i.status === 'closed').length,
  };

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return db.items
      .filter((i) => i.status === view)
      .filter((i) => !needle || `${i.ticket_id} ${i.subject} ${i.raised_by}`.toLowerCase().includes(needle))
      .sort((a, b) =>
        view === 'closed' ? b.closed_at.localeCompare(a.closed_at) : b.last_activity_at.localeCompare(a.last_activity_at),
      );
  }, [db.items, view, q]);

  return (
    <div>
      <div className="toolbar">
        <div className="seg">
          {(['open', 'closed'] as View[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'open' ? 'Open' : 'Closed'} <span className="count">{counts[v]}</span>
            </button>
          ))}
        </div>
        <input className="search" placeholder="Cari subject, ticket, nama…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" onClick={() => setCreating(true)}>
          + Issue baru
        </button>
      </div>

      {list.length === 0 ? (
        <div className="empty">
          {db.items.length === 0 ? (
            <>
              Belum ada issue. Klik <strong>+ Issue baru</strong> untuk mulai.
            </>
          ) : (
            'Tidak ada issue di sini.'
          )}
        </div>
      ) : (
        <div className="list">
          {list.map((i) => {
            const last = lastUpdate(db, i.id);
            const stale = isStale(i, now);
            return (
              <button key={i.id} className={`row-item ${stale ? 'is-stale' : ''}`} onClick={() => setOpenId(i.id)}>
                <div className="ri-main">
                  <div className="ri-title">{i.subject}</div>
                  <div className="ri-meta">
                    {i.ticket_id && <span className="mono">{i.ticket_id}</span>}
                    {i.raised_by && <span>Raised by {i.raised_by}</span>}
                  </div>
                  {last && (
                    <div className="ri-last">
                      <span className="muted">
                        {fmtWib(last.created_at, last.date_precision)}
                        {last.kind !== 'import' && last.author && ` · ${last.author}`}:
                      </span>{' '}
                      {last.body}
                    </div>
                  )}
                </div>
                <div className="ri-side">
                  {i.status === 'closed' ? (
                    <span className="pill closed">Closed</span>
                  ) : stale ? (
                    <span className="badge stale" title="Tidak ada update lebih dari 48 jam">
                      No update &gt;48h
                    </span>
                  ) : null}
                  <span className="muted small" title={fmtWib(i.last_activity_at)}>
                    {i.status === 'closed' ? `closed ${ago(i.closed_at, now)}` : ago(i.last_activity_at, now)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {openId && <IssueDrawer id={openId} onClose={() => setOpenId(null)} />}
      {creating && (
        <IssueForm
          onClose={(id) => {
            setCreating(false);
            if (id) setOpenId(id);
          }}
        />
      )}
    </div>
  );
}
