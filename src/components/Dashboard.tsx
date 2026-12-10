import { useState, type ReactNode } from 'react';
import { useApp } from '../context';
import { followUp, isStale, needsAck } from '../lib/selectors';
import { ackWindowStart, ago, fmtShortDate, fmtWib, shiftAt, todayWib, wibIso } from '../lib/shift';
import AckAllButton from './AckAll';
import Avatar from './Avatar';
import { IconAlert, IconArrowUpRight, IconCheckCircle, IconClock, IconLayers, IconMessage, IconNote } from './Icons';

const OFF = 7 * 3_600_000;
const RECENT_LIMIT = 10;

function greeting(now: number): string {
  const h = new Date(now + OFF).getUTCHours();
  if (h < 11) return 'Good morning';
  if (h < 15) return 'Good afternoon';
  if (h < 18) return 'Good evening';
  return 'Good night';
}

function longDate(now: number): string {
  return new Date(now + OFF).toLocaleDateString('en-GB', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

interface StatProps {
  icon: ReactNode;
  tone: string;
  value: number;
  label: string;
  hint: string;
  flag?: string;
  href: string;
}

function Stat({ icon, tone, value, label, hint, flag, href }: StatProps) {
  return (
    <a className="stat-card" href={href}>
      <div className="stat-top">
        <span className={`stat-icon tone-${tone}`}>{icon}</span>
        <span className="stat-corner">
          {flag && <span className={`flag tone-${tone}`}>{flag}</span>}
          <IconArrowUpRight size={16} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-hint">{hint}</div>
    </a>
  );
}

export default function Dashboard() {
  const { db, now, me, openIssue } = useApp();
  const today = todayWib(now);
  const month = today.slice(0, 7);
  const shift = shiftAt(now);

  const open = db.items.filter((i) => i.status === 'open');
  const pending = db.items.filter((i) => i.status === 'pending');
  const remindToday = pending.filter((i) => i.remind_at === today).length;
  const stale = db.items.filter((i) => isStale(i, now)).sort((a, b) => a.last_activity_at.localeCompare(b.last_activity_at));
  const toAck = db.items.filter((i) => needsAck(i, now)).sort((a, b) => a.acked_at.localeCompare(b.acked_at));
  const ackSince = fmtWib(wibIso(ackWindowStart(now))).slice(6);
  const closedMonth = db.items.filter((i) => i.status === 'closed' && i.closed_at.startsWith(month)).length;
  const newToday = db.items.filter((i) => i.created_at.startsWith(today)).length;

  const [showAll, setShowAll] = useState(false);
  const allRecent = db.notes
    .filter((n) => n.kind !== 'import' && n.date_precision === 'exact')
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const recent = showAll ? allRecent : allRecent.slice(0, RECENT_LIMIT);
  const subjectOf = (id: string) => db.items.find((i) => i.id === id);

  return (
    <div className="dash">
      <div className="eyebrow">{longDate(now)}</div>
      <h1 className="hero">
        {greeting(now)}
        {me ? `, ${me}` : ''}
      </h1>
      <p className="lede">
        Open and pending issues, follow-ups, and today's updates. Current shift: <strong>{shift.code}</strong>.
      </p>

      <div className="stat-grid">
        <Stat icon={<IconLayers />} tone="blue" value={open.length} label="Open issues" hint={`${newToday} raised today`} href="#work-items" />
        <Stat
          icon={<IconAlert />}
          tone="orange"
          value={stale.length}
          label="Needs follow-up"
          hint="Remind date reached, or no update >48h"
          flag={stale.length ? 'Action' : undefined}
          href="#work-items/stale"
        />
        <Stat
          icon={<IconNote />}
          tone="blue"
          value={toAck.length}
          label="Needs ack"
          hint={`Recheck open issues since ${ackSince}`}
          flag={toAck.length ? 'Action' : undefined}
          href="#work-items/ack"
        />
        <Stat
          icon={<IconClock />}
          tone="violet"
          value={pending.length}
          label="Pending"
          hint={remindToday ? `${remindToday} to remind today` : 'Waiting on another team'}
          href="#work-items/pending"
        />
        <Stat icon={<IconCheckCircle />} tone="green" value={closedMonth} label="Closed this month" hint="Resolved and closed" href="#work-items/closed" />
      </div>

      <div className="panels">
        <section className="panel">
          <header className="panel-head">
            <span className="stat-icon tone-violet small">
              <IconMessage size={16} />
            </span>
            <div>
              <div className="panel-title">Latest updates</div>
              <div className="panel-sub">Most recent timeline entries across all issues</div>
            </div>
          </header>
          {recent.length === 0 ? (
            <div className="panel-empty">No updates yet.</div>
          ) : (
            <ul className={`feed ${showAll ? 'expanded' : ''}`}>
              {recent.map((n) => {
                const item = subjectOf(n.item_id);
                if (!item) return null;
                return (
                  <li key={n.id}>
                    <button className="feed-row" onClick={() => openIssue(item.id)}>
                      <span className="time-chip">
                        <strong>{fmtWib(n.created_at).slice(6)}</strong>
                        <span>{fmtWib(n.created_at).slice(0, 5)}</span>
                      </span>
                      <Avatar name={n.author} size={30} />
                      <span className="feed-main">
                        <span className="feed-meta">
                          {item.ticket_id && <span className="ticket-chip">{item.ticket_id}</span>}
                          <span className="muted">
                            {n.author || 'Unknown'} · {n.shift}
                          </span>
                        </span>
                        <span className="feed-subject">{item.subject}</span>
                        <span className={`feed-body ${n.kind === 'system' ? 'muted' : ''}`}>{n.body}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {allRecent.length > RECENT_LIMIT && (
            <button className="feed-more" onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show less' : `Show all ${allRecent.length} updates`}
            </button>
          )}
        </section>

        <div className="panels-col">
        <section className="panel">
          <header className="panel-head">
            <span className="stat-icon tone-orange small">
              <IconAlert size={16} />
            </span>
            <div className="grow">
              <div className="panel-title">Needs follow-up</div>
              <div className="panel-sub">Remind date reached, or no update for more than 48h</div>
            </div>
            <a className="link-btn" href="#work-items/stale">
              Open list →
            </a>
          </header>
          {stale.length === 0 ? (
            <div className="panel-empty">Everything has been followed up. 🎉</div>
          ) : (
            <ul className="fu-list">
              {stale.slice(0, 8).map((i) => (
                <li key={i.id}>
                  <button className="fu-row" onClick={() => openIssue(i.id)}>
                    <span className="fu-main">
                      <span className="fu-subject">{i.subject}</span>
                      {i.ticket_id && <span className="ticket-chip">{i.ticket_id}</span>}
                    </span>
                    <span className="fu-age">
                      {followUp(i, now) === 'remind' ? `Remind ${fmtShortDate(i.remind_at)}` : ago(i.last_activity_at, now)}
                    </span>
                  </button>
                </li>
              ))}
              {stale.length > 8 && <li className="panel-more">+{stale.length - 8} more</li>}
            </ul>
          )}
        </section>

        <section className="panel">
          <header className="panel-head">
            <span className="stat-icon tone-blue small">
              <IconCheckCircle size={16} />
            </span>
            <div className="grow">
              <div className="panel-title">Needs ack</div>
              <div className="panel-sub">Recheck the emails since {ackSince}, then press Ack</div>
            </div>
            <AckAllButton />
            <a className="link-btn" href="#work-items/ack">
              Open list →
            </a>
          </header>
          {toAck.length === 0 ? (
            <div className="panel-empty">All emails have been checked this round.</div>
          ) : (
            <ul className="fu-list">
              {toAck.slice(0, 8).map((i) => (
                <li key={i.id}>
                  <button className="fu-row" onClick={() => openIssue(i.id)}>
                    <span className="fu-main">
                      <span className="fu-subject">{i.subject}</span>
                      {i.ticket_id && <span className="ticket-chip">{i.ticket_id}</span>}
                    </span>
                    <span className="fu-age">{i.acked_at ? `Acked ${ago(i.acked_at, now)}` : 'Never acked'}</span>
                  </button>
                </li>
              ))}
              {toAck.length > 8 && <li className="panel-more">+{toAck.length - 8} more</li>}
            </ul>
          )}
        </section>
        </div>
      </div>
    </div>
  );
}
