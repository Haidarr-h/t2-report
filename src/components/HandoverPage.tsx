import { useMemo, useState } from 'react';
import { useApp } from '../context';
import { buildHandoverText } from '../lib/handoverText';
import { ackHandover, submitHandover } from '../lib/ops';
import { activeTasks, isDue, isOpen, isStale, sortItems, taskDoneFor, touchedSince } from '../lib/selectors';
import { fmtShortDate, fmtWib, nextShiftNo } from '../lib/shift';
import type { Decision } from '../lib/types';
import { ItemBadges, StatusPill } from './Badges';

const DECISIONS: [Decision, string][] = [
  ['carry', 'Lanjut'],
  ['action', 'Perlu action'],
  ['close', 'Close'],
];

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function HandoverPage() {
  const { db, me, now, shift, mutate, toast } = useApp();
  const open = useMemo(() => sortItems(db.items.filter((i) => isOpen(i) && i.bucket !== 'takedown'), now), [db.items, now]);
  const defaults = useMemo(
    () => Object.fromEntries(open.map((i) => [i.id, (i.status === 'need_action' ? 'action' : 'carry') as Decision])),
    [open],
  );
  const [overrides, setOverrides] = useState<Record<string, Decision>>({});
  const [generalNote, setGeneralNote] = useState('');
  const [showHistory, setShowHistory] = useState<string | null>(null);
  const decisions = { ...defaults, ...overrides };

  const text = buildHandoverText(db, { author: me, shift, decisions, generalNote, now });
  const touched = touchedSince(db, shift.startMs);
  const touchedItems = db.items.filter((i) => touched.has(i.id));
  const staleUntouched = open.filter((i) => isStale(i, now) && !touched.has(i.id));
  const undoneTasks = activeTasks(db).filter((t) => !taskDoneFor(db, t, shift));
  const thisShift = db.handovers.filter((h) => h.shift_date === shift.date && h.shift_no === String(shift.no));
  const history = [...db.handovers].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 30);

  const submit = async () => {
    await mutate((d) => {
      submitHandover(d, { author: me, shift, decisions, generalNote, text });
    });
    setOverrides({});
    setGeneralNote('');
    toast((await copy(text)) ? 'Handover tersimpan & teks dicopy' : 'Handover tersimpan');
  };

  return (
    <div className="handover">
      <div className="page-head">
        <h1>
          Handover Shift {shift.no} → Shift {nextShiftNo(shift.no)} <span className="muted">· {fmtShortDate(shift.date)}</span>
        </h1>
        {thisShift.length > 0 && (
          <p className="banner info">
            Sudah ada handover untuk shift ini: {thisShift.map((h) => `${h.author} (${fmtWib(h.created_at)})`).join(', ')}. Submit lagi akan
            membuat versi baru.
          </p>
        )}
      </div>

      <div className="cols">
        <section className="card">
          <h3>Cek sebelum handover</h3>
          <ul className="checks">
            <li className={staleUntouched.length ? 'bad' : 'ok'}>
              {staleUntouched.length ? `${staleUntouched.length} item belum di-FU >48 jam` : 'Tidak ada item yang lewat 48 jam tanpa FU'}
            </li>
            <li className={open.some((i) => isDue(i, now)) ? 'bad' : 'ok'}>
              {open.filter((i) => isDue(i, now)).length} item due / overdue
            </li>
            <li className={undoneTasks.length ? 'bad' : 'ok'}>
              {undoneTasks.length ? `Recurring task belum selesai: ${undoneTasks.map((t) => t.name).join(', ')}` : 'Semua recurring task selesai'}
            </li>
            <li className="ok">{touchedItems.length} item di-update di shift ini</li>
          </ul>
          {staleUntouched.length > 0 && (
            <div className="mini-list">
              {staleUntouched.map((i) => (
                <div key={i.id}>
                  ⚠️ {i.title} <span className="muted">(last {fmtWib(i.last_activity_at)})</span>
                </div>
              ))}
            </div>
          )}
          {touchedItems.length > 0 && (
            <>
              <h4>Perubahan di shift ini</h4>
              <div className="mini-list">
                {touchedItems.map((i) => {
                  const ns = touched.get(i.id)!;
                  return (
                    <div key={i.id}>
                      <strong>{i.title}</strong>{' '}
                      <span className="muted">
                        — {ns.length} catatan oleh {[...new Set(ns.map((n) => n.author))].join(', ')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        <section className="card">
          <h3>Keputusan per item ({open.length})</h3>
          <p className="muted small">“Perlu action” = shift berikutnya harus mengerjakan sesuatu. “Close” menutup item saat handover disubmit.</p>
          <div className="decisions">
            {open.map((i) => (
              <div key={i.id} className={`decision d-${decisions[i.id]}`}>
                <div className="d-main">
                  <div className="d-title">{i.title}</div>
                  <div className="badges">
                    <StatusPill status={i.status} />
                    <ItemBadges item={i} now={now} />
                    {i.bucket === 'standstill' && <span className="badge soft">Standstill</span>}
                  </div>
                </div>
                <div className="seg small">
                  {DECISIONS.map(([d, label]) => (
                    <button key={d} className={decisions[i.id] === d ? 'on' : ''} onClick={() => setOverrides({ ...overrides, [i.id]: d })}>
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {open.length === 0 && <div className="empty">Tidak ada item terbuka.</div>}
          </div>
          <label>
            Catatan umum untuk shift berikutnya
            <textarea rows={3} value={generalNote} onChange={(e) => setGeneralNote(e.target.value)} />
          </label>
        </section>
      </div>

      <section className="card">
        <div className="row">
          <h3>Preview teks HO</h3>
          <div className="spacer" />
          <button className="ghost" onClick={async () => toast((await copy(text)) ? 'Dicopy' : 'Gagal copy')}>
            Copy
          </button>
          <button className="primary" onClick={submit}>
            Submit handover sebagai {me}
          </button>
        </div>
        <pre className="ho-text">{text}</pre>
      </section>

      <section className="card">
        <h3>Riwayat handover</h3>
        {history.length === 0 && <p className="muted">Belum ada.</p>}
        <div className="history">
          {history.map((h) => (
            <div key={h.id} className="hist">
              <div className="row">
                <button className="ghost small" onClick={() => setShowHistory(showHistory === h.id ? null : h.id)}>
                  {showHistory === h.id ? '▾' : '▸'}
                </button>
                <strong>
                  S{h.shift_no} → S{nextShiftNo(Number(h.shift_no) as 1 | 2 | 3)} · {fmtShortDate(h.shift_date)}
                </strong>
                <span className="muted">
                  oleh {h.author}, {fmtWib(h.created_at)}
                </span>
                <div className="spacer" />
                {h.acked_by ? (
                  <span className="badge ok">
                    ✓ {h.acked_by} {fmtWib(h.acked_at)}
                  </span>
                ) : (
                  <button className="small" onClick={() => mutate((d) => ackHandover(d, h.id, me))}>
                    Acknowledge
                  </button>
                )}
                <button className="ghost small" onClick={async () => toast((await copy(h.text)) ? 'Dicopy' : 'Gagal copy')}>
                  Copy
                </button>
              </div>
              {showHistory === h.id && <pre className="ho-text">{h.text}</pre>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
