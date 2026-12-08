import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { activeAnnouncements, isDue, isOpen, isStale, lastHumanNote, sortItems } from '../lib/selectors';
import { ago, fmtWib } from '../lib/shift';
import { BUCKET_LABEL, STATUS_LABEL, STATUSES, type Bucket, type Status } from '../lib/types';
import { ItemBadges, StatusPill } from './Badges';
import ItemDrawer from './ItemDrawer';
import ItemForm from './ItemForm';

type View = Bucket | 'closed';
type Quick = '' | 'stale' | 'due' | 'mine';

export default function Board() {
  const { db, now, me } = useApp();
  const [view, setView] = useState<View>('active');
  const [quick, setQuick] = useState<Quick>('');
  const [status, setStatus] = useState<Status | ''>('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const open = db.items.filter(isOpen);
  const counts = {
    active: open.filter((i) => i.bucket === 'active').length,
    standstill: open.filter((i) => i.bucket === 'standstill').length,
    takedown: open.filter((i) => i.bucket === 'takedown').length,
    closed: db.items.length - open.length,
  };
  const stale = open.filter((i) => isStale(i, now)).length;
  const due = open.filter((i) => isDue(i, now)).length;
  const needAction = open.filter((i) => i.status === 'need_action').length;

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const base = db.items.filter((i) => (view === 'closed' ? !isOpen(i) : isOpen(i) && i.bucket === view));
    const filtered = base.filter((i) => {
      if (status && i.status !== status) return false;
      if (quick === 'stale' && !isStale(i, now)) return false;
      if (quick === 'due' && !isDue(i, now)) return false;
      if (quick === 'mine' && i.pic !== me) return false;
      if (needle) {
        const hay = `${i.ticket_id} ${i.title} ${i.tag} ${i.service} ${i.waiting_on} ${i.pic} ${i.email_subject}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    return view === 'closed'
      ? filtered.sort((a, b) => b.closed_at.localeCompare(a.closed_at))
      : sortItems(filtered, now);
  }, [db.items, view, status, quick, q, now, me]);

  const ann = activeAnnouncements(db, now);

  return (
    <div>
      {ann.length > 0 && (
        <div className="announcements">
          {ann.map((a) => (
            <div key={a.id} className="ann">
              🚨 {a.body}
            </div>
          ))}
        </div>
      )}

      <div className="stats">
        <button className={`stat ${quick === '' && status === 'need_action' ? 'on' : ''}`} onClick={() => { setStatus(status === 'need_action' ? '' : 'need_action'); setQuick(''); }}>
          <span className="num danger">{needAction}</span>
          <span>Need action</span>
        </button>
        <button className={`stat ${quick === 'stale' ? 'on' : ''}`} onClick={() => setQuick(quick === 'stale' ? '' : 'stale')}>
          <span className="num warn">{stale}</span>
          <span>Needs FU &gt;48h</span>
        </button>
        <button className={`stat ${quick === 'due' ? 'on' : ''}`} onClick={() => setQuick(quick === 'due' ? '' : 'due')}>
          <span className="num accent">{due}</span>
          <span>Due / overdue</span>
        </button>
        <button className={`stat ${quick === 'mine' ? 'on' : ''}`} onClick={() => setQuick(quick === 'mine' ? '' : 'mine')}>
          <span className="num">{open.filter((i) => i.pic === me).length}</span>
          <span>PIC saya</span>
        </button>
      </div>

      <div className="toolbar">
        <div className="seg">
          {(['active', 'standstill', 'takedown', 'closed'] as View[]).map((v) => (
            <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
              {v === 'closed' ? 'Closed' : BUCKET_LABEL[v as Bucket]} <span className="count">{counts[v]}</span>
            </button>
          ))}
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value as Status | '')}>
          <option value="">All statuses</option>
          {STATUSES.filter((s) => s !== 'closed').map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
        <input className="search" placeholder="Cari ticket, judul, service, PIC…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" onClick={() => setCreating(true)}>
          + Item baru
        </button>
      </div>

      {list.length === 0 ? (
        <div className="empty">
          {db.items.length === 0 ? (
            <>
              Belum ada item. Tambah lewat <strong>+ Item baru</strong>, atau paste HO yang sekarang di tab <a href="#import">Import</a>.
            </>
          ) : (
            'Tidak ada item yang cocok dengan filter.'
          )}
        </div>
      ) : (
        <div className="list">
          {list.map((i) => {
            const last = lastHumanNote(db, i.id);
            return (
              <button key={i.id} className={`row-item ${isStale(i, now) ? 'is-stale' : ''}`} onClick={() => setOpenId(i.id)}>
                <div className="ri-main">
                  <div className="ri-title">
                    {i.tag && <span className="tag">{i.tag}</span>}
                    <span>{i.title}</span>
                  </div>
                  <div className="ri-meta">
                    {i.ticket_id && <span className="mono">{i.ticket_id}</span>}
                    {i.service && <span>{i.service}</span>}
                    {i.waiting_on && <span>⏳ {i.waiting_on}</span>}
                    {i.pic && <span>👤 {i.pic}</span>}
                  </div>
                  {last && (
                    <div className="ri-last">
                      <span className="muted">
                        {fmtWib(last.created_at, last.date_precision)}
                        {last.kind !== 'import' && ` · ${last.author}`}:
                      </span>{' '}
                      {last.body}
                    </div>
                  )}
                </div>
                <div className="ri-side">
                  <StatusPill status={i.status} />
                  <div className="badges">
                    <ItemBadges item={i} now={now} />
                  </div>
                  <span className="muted small" title={fmtWib(i.last_activity_at)}>
                    {ago(i.last_activity_at, now)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {openId && <ItemDrawer id={openId} onClose={() => setOpenId(null)} />}
      {creating && (
        <ItemForm
          onClose={(id) => {
            setCreating(false);
            if (id) setOpenId(id);
          }}
        />
      )}
    </div>
  );
}
