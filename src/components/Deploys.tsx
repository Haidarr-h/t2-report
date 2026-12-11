import { useState } from 'react';
import { useApp } from '../context';
import { OUTCOME_LABEL, outcomeClass } from '../lib/ops';
import { isDeployClosed, needsResult } from '../lib/selectors';
import { fmtDate, fmtWib, todayWib } from '../lib/shift';
import type { Deploy } from '../lib/types';
import DeployDialog from './DeployDialog';
import { IconChevronRight } from './Icons';

type Tab = 'open' | 'closed';

/** "Today", "Tomorrow", "in 3 days", "2 days ago" */
function relDay(date: string, today: string): string {
  const days = Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

/** Support deployments: info arrives in shift 1, goes to shift 2, shift 3 executes. Open until a result is recorded. */
export default function Deploys() {
  const { db, now } = useApp();
  const [tab, setTab] = useState<Tab>('open');
  const [editing, setEditing] = useState<string | null>(null); // deploy id, or 'new'
  const today = todayWib(now);

  const open = db.deploys.filter((d) => !isDeployClosed(d)).sort((a, b) => a.exec_date.localeCompare(b.exec_date) || a.created_at.localeCompare(b.created_at));
  const closed = db.deploys.filter((d) => isDeployClosed(d)).sort((a, b) => b.exec_date.localeCompare(a.exec_date) || b.created_at.localeCompare(a.created_at));
  const list = tab === 'open' ? open : closed;

  const status = (d: Deploy) =>
    d.outcome ? (
      <span className={`status ${outcomeClass(d.outcome)}`}>{OUTCOME_LABEL[d.outcome] ?? d.outcome}</span>
    ) : needsResult(d, now) ? (
      <span className="status s-stale">Needs result</span>
    ) : (
      <span className="status s-open">Scheduled</span>
    );

  return (
    <div>
      <div className="eyebrow">Handover</div>
      <h1 className="hero">Support deploy</h1>
      <p className="lede">Deployments to execute: shift 1 collects the info, shift 2 passes it on, shift 3 executes. It stays open until you record how it went.</p>

      <div className="table-card">
        <div className="tabs-row">
          <button className={`tab ${tab === 'open' ? 'on' : ''}`} onClick={() => setTab('open')}>
            Open<span className="tab-count">{open.length}</span>
          </button>
          <button className={`tab ${tab === 'closed' ? 'on' : ''}`} onClick={() => setTab('closed')}>
            Closed<span className="tab-count">{closed.length}</span>
          </button>
        </div>
        <div className="filter-row">
          <span className="muted small">{list.length} deployment(s)</span>
          <div className="spacer" />
          <button className="primary small" onClick={() => setEditing('new')}>
            New deployment
          </button>
        </div>

        {list.length === 0 ? (
          <div className="panel-empty">{tab === 'open' ? 'No open deployments. Click “New deployment” to add one.' : 'No closed deployments yet.'}</div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="col-ticket">CRQ / SR</th>
                  <th className="col-subject">Related email</th>
                  <th className="col-when">Execution</th>
                  <th className="col-status">{tab === 'open' ? 'Status' : 'Result'}</th>
                  <th className="col-go" aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {list.map((d) => (
                  <tr key={d.id} onClick={() => setEditing(d.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setEditing(d.id)}>
                    <td className="col-ticket">{d.ref ? <span className="ticket-chip">{d.ref}</span> : <span className="muted">—</span>}</td>
                    <td className="col-subject">
                      <div className="cell-title">{d.email || <span className="muted">No related email</span>}</div>
                      {(d.outcome_note || d.notes) && <div className="cell-sub">{d.outcome_note || d.notes.split('\n').at(-1)}</div>}
                      {d.outcome === 'deleted' && (
                        <div className="cell-sub">
                          Deleted by {d.outcome_by || 'unknown'}, {fmtWib(d.outcome_at)}
                        </div>
                      )}
                    </td>
                    <td className="col-when">
                      <div>{fmtDate(d.exec_date)}</div>
                      <div className="cell-sub">{relDay(d.exec_date, today)}</div>
                    </td>
                    <td className="col-status">{status(d)}</td>
                    <td className="col-go">
                      <IconChevronRight size={16} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {editing && <DeployDialog key={editing} id={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}
