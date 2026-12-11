import { useEffect, useMemo, useRef } from 'react';
import { useApp } from '../context';
import { closedIn, followUp, isStale, lastUpdate, needsAck, searchNotes, snippet, type Period } from '../lib/selectors';
import { ago, fmtRemind, fmtWib } from '../lib/shift';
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

interface Props {
  view: View;
  /** Closed tab only: which month. */
  period: Period;
  /** Arrived by typing in the top search box: continue typing in the one here. */
  focusSearch: boolean;
  onSearchFocused: () => void;
}

export default function WorkItems({ view, period, focusSearch, onSearchFocused }: Props) {
  const { db, now, me, q, setQ, openIssue } = useApp();
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!focusSearch || !search.current) return;
    const el = search.current;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    onSearchFocused();
  }, [focusSearch, onSearchFocused]);

  // On a narrow screen the tabs scroll sideways: bring the selected one into view.
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabs.current;
    const on = row?.querySelector('.on');
    if (!row || !on) return;
    const r = row.getBoundingClientRect();
    const t = on.getBoundingClientRect();
    if (t.left < r.left || t.right > r.right) row.scrollLeft += t.left - r.left - 40;
  }, [view]);

  const match: Record<View, (i: Item) => boolean> = {
    open: (i) => i.status === 'open',
    pending: (i) => i.status === 'pending',
    stale: (i) => isStale(i, now),
    ack: (i) => needsAck(i, now),
    mine: (i) => !!me && i.raised_by.toLowerCase() === me.toLowerCase(),
    closed: (i) => i.status === 'closed',
    all: () => true,
  };

  const needle = q.trim().toLowerCase();
  const inNotes = useMemo(() => (needle ? searchNotes(db, needle) : null), [db, needle]);
  const list = useMemo(() => {
    return db.items
      .filter(match[view])
      .filter((i) => view !== 'closed' || closedIn(i, period, now))
      .filter((i) => !needle || `${i.ticket_id} ${i.subject} ${i.raised_by}`.toLowerCase().includes(needle) || inNotes?.has(i.id))
      .sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db.items, view, period, needle, inNotes, now, me]);

  return (
    <div>
      <div className="eyebrow">Tracker</div>
      <h1 className="hero">Work items</h1>
      <p className="lede">Every T2 issue raised from email. Open one to add an update, set it pending, or close it.</p>

      <div className="table-card">
        <div className="tabs-row" ref={tabs}>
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
            <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ticket, subject, updates…" />
            {q && (
              <button className="icon-btn" onClick={() => setQ('')} aria-label="Clear search">
                <IconX size={14} />
              </button>
            )}
          </label>
          {view === 'closed' && (
            <label className="inline period-filter">
              Closed
              <select
                value={period}
                onChange={(e) => {
                  location.hash = `work-items/closed/${e.target.value}`;
                }}
              >
                <option value="this-month">This month</option>
                <option value="last-month">Last month</option>
                <option value="all">All time</option>
              </select>
            </label>
          )}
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
                  // Found in an update: show that one, with the word marked.
                  const hit = snippet(inNotes?.get(i.id)?.body ?? '', needle);
                  const fu = followUp(i, now);
                  return (
                    <tr key={i.id} onClick={() => openIssue(i.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && openIssue(i.id)}>
                      <td className="col-ticket">{i.ticket_id ? <span className="ticket-chip">{i.ticket_id}</span> : <span className="muted">—</span>}</td>
                      <td className="col-subject">
                        <div className="cell-title">{i.subject}</div>
                        {hit ? (
                          <div className="cell-sub">
                            {hit[0]}
                            <mark>{hit[1]}</mark>
                            {hit[2]}
                          </div>
                        ) : (
                          last && <div className="cell-sub">{last.body}</div>
                        )}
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
                            {i.remind_at && ` · ${fmtRemind(i.remind_at, i.remind_time)}`}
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
