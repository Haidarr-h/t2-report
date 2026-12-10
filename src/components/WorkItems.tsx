import { useMemo } from 'react';
import { useApp } from '../context';
import { followUp, isStale, lastUpdate, needsAck } from '../lib/selectors';
import { ago, fmtShortDate, fmtWib } from '../lib/shift';
import type { Item } from '../lib/types';
import AckAllButton from './AckAll';
import Avatar from './Avatar';
import { IconChevronRight, IconSearch, IconX } from './Icons';

export type View = 'open' | 'pending' | 'stale' | 'ack' | 'mine' | 'closed' | 'all';

const VIEWS: { id: View; label: string }[] = [
  { id: 'open', label: 'Open' },
  { id: 'pending', label: 'Pending' },
  { id: 'stale', label: 'Needs follow-up' },
  { id: 'ack', label: 'Needs ack' },
  { id: 'mine', label: 'Raised by me' },
  { id: 'closed', label: 'Closed' },
  { id: 'all', label: 'All' },
];

export default function WorkItems({ view }: { view: View }) {
  const { db, now, me, q, setQ, openIssue } = useApp();

  const match: Record<View, (i: Item) => boolean> = {
    open: (i) => i.status === 'open',
    pending: (i) => i.status === 'pending',
    stale: (i) => isStale(i, now),
    ack: (i) => needsAck(i, now),
    mine: (i) => !!me && i.raised_by.toLowerCase() === me.toLowerCase(),
    closed: (i) => i.status === 'closed',
    all: () => true,
  };

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return db.items
      .filter(match[view])
      .filter((i) => !needle || `${i.ticket_id} ${i.subject} ${i.raised_by}`.toLowerCase().includes(needle))
      .sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.items, view, q, now, me]);

  return (
    <div>
      <div className="eyebrow">Tracker</div>
      <h1 className="hero">Work items</h1>
      <p className="lede">Every T2 issue raised from email. Open one to add an update, set it pending, or close it.</p>

      <div className="table-card">
        <div className="tabs-row">
          {VIEWS.map((v) => (
            <a key={v.id} href={`#work-items/${v.id}`} className={`tab ${view === v.id ? 'on' : ''}`}>
              {v.label}
              <span className="tab-count">{db.items.filter(match[v.id]).length}</span>
            </a>
          ))}
        </div>

        <div className="filter-row">
          <label className="search-field">
            <IconSearch size={16} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ticket, subject, raised by…" />
            {q && (
              <button className="icon-btn" onClick={() => setQ('')} aria-label="Clear search">
                <IconX size={14} />
              </button>
            )}
          </label>
          <span className="muted small">{list.length} item(s)</span>
          {view === 'ack' && (
            <>
              <div className="spacer" />
              <AckAllButton />
            </>
          )}
        </div>

        {list.length === 0 ? (
          <div className="panel-empty">{db.items.length ? 'No issues match this view.' : 'No issues yet. Click “New issue” to raise one.'}</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="col-ticket">Ticket</th>
                  <th className="col-subject">Subject</th>
                  <th className="col-person">Raised by</th>
                  <th className="col-when">Last update</th>
                  <th className="col-status">Status</th>
                  <th className="col-go" aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {list.map((i) => {
                  const last = lastUpdate(db, i.id);
                  const fu = followUp(i, now);
                  return (
                    <tr key={i.id} onClick={() => openIssue(i.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openIssue(i.id)}>
                      <td className="col-ticket">{i.ticket_id ? <span className="ticket-chip">{i.ticket_id}</span> : <span className="muted">—</span>}</td>
                      <td className="col-subject">
                        <div className="cell-title">{i.subject}</div>
                        {last && <div className="cell-sub">{last.body}</div>}
                      </td>
                      <td className="col-person">
                        {i.raised_by ? (
                          <span className="person">
                            <Avatar name={i.raised_by} size={26} />
                            <span>{i.raised_by}</span>
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="col-when">
                        <div>{ago(i.last_activity_at, now)}</div>
                        <div className="cell-sub mono">{fmtWib(i.last_activity_at, last?.date_precision)}</div>
                        {last && last.kind !== 'import' && last.author && (
                          <div className="cell-sub" title={last.author}>
                            {last.author}
                          </div>
                        )}
                      </td>
                      <td className="col-status">
                        {i.status === 'closed' ? (
                          <span className="status s-closed">Closed</span>
                        ) : fu ? (
                          <span className="status s-stale">{fu === 'remind' ? 'Remind date' : 'Needs follow-up'}</span>
                        ) : i.status === 'pending' ? (
                          <span className="status s-pending">Pending</span>
                        ) : (
                          <span className="status s-open">Open</span>
                        )}
                        {i.status === 'pending' && (
                          <div className="cell-sub" title={i.pending_reason}>
                            {i.pending_reason}
                            {i.remind_at && ` · ${fmtShortDate(i.remind_at)}`}
                          </div>
                        )}
                      </td>
                      <td className="col-go">
                        <IconChevronRight size={16} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
