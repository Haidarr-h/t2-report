import { useState } from 'react';
import { useApp } from '../context';
import { setShiftPeople } from '../lib/ops';
import { isOffDay, leaveOn, peopleOn, ROTA_SHIFTS, rosterNames } from '../lib/selectors';
import { fmtDate } from '../lib/shift';
import Modal from './Modal';

/**
 * One shift on one day. The team is already listed (it follows the rotation), so the usual job is to tick who is on
 * leave. Swaps: remove someone with ✕, or add another name.
 */
export default function ScheduleDialog({ date, shift, onClose }: { date: string; shift: string; onClose: () => void }) {
  const { db, me, mutate, toast, saving } = useApp();
  const info = ROTA_SHIFTS.find((s) => s.code === shift)!;
  const [initial] = useState(() => ({ team: peopleOn(db, date, shift), leave: leaveOn(db, date, shift), off: isOffDay(db, date, shift) }));
  const [team, setTeam] = useState<string[]>(initial.team);
  const [leave, setLeave] = useState<string[]>(initial.leave);
  const [off, setOff] = useState(initial.off);
  const [draft, setDraft] = useState('');
  const roster = rosterNames(db).filter((n) => !team.includes(n));

  /** Where else a person already works that day (another shift = probably a mistake). */
  const elsewhere = (n: string) => ROTA_SHIFTS.filter((s) => s.code !== shift && peopleOn(db, date, s.code).includes(n)).map((s) => s.label);
  const dirty = off !== initial.off || team.join('|') !== initial.team.join('|') || leave.slice().sort().join('|') !== initial.leave.slice().sort().join('|') || draft.trim() !== '';

  const add = () => {
    const n = draft.trim().replace(/\s+/g, ' ');
    if (!n || n.toUpperCase() === 'OFF') return;
    const known = rosterNames(db).find((r) => r.toLowerCase() === n.toLowerCase()) ?? n;
    setTeam((t) => (t.includes(known) ? t : [...t, known]));
    setOff(false);
    setDraft('');
  };

  const save = async (names: string[], leaving: string[], msg: string) => {
    if (saving) return;
    try {
      await mutate((d) => setShiftPeople(d, date, shift, names, me, leaving));
      toast(msg);
      onClose();
    } catch {
      /* the error banner already shows it */
    }
  };

  return (
    <Modal label={`${info.label} ${fmtDate(date)}`} dirty={dirty} onClose={onClose}>
      {(close) => (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) return add();
            save(off ? ['OFF'] : team, leave.filter((n) => team.includes(n)), 'Schedule saved');
          }}
        >
          <div className="row between">
            <h2>
              {info.label} <span className="muted small">{info.hours}</span>
            </h2>
            <button type="button" className="ghost" onClick={close} aria-label="Close">
              ✕
            </button>
          </div>
          <p className="muted small">{fmtDate(date)}. Tick the people who are on leave.</p>

          {team.length === 0 && <p className="muted">Nobody listed yet. Add a name below.</p>}
          <ul className="sch-team">
            {team.map((n) => (
              <li key={n} className={leave.includes(n) ? 'on-leave' : ''}>
                <label className="sch-line">
                  <input type="checkbox" checked={leave.includes(n)} disabled={off} onChange={(e) => setLeave((l) => (e.target.checked ? [...l, n] : l.filter((x) => x !== n)))} />
                  <span className="sch-name">{n}</span>
                  <span className="sch-tag">{leave.includes(n) ? 'On leave' : 'Leave?'}</span>
                  {elsewhere(n).length > 0 && <span className="badge stale">also {elsewhere(n).join(', ')}</span>}
                </label>
                <button type="button" className="ghost small" title="Take off this shift (swap)" aria-label={`Remove ${n}`} onClick={() => (setTeam((t) => t.filter((x) => x !== n)), setLeave((l) => l.filter((x) => x !== n)))}>
                  ✕
                </button>
              </li>
            ))}
          </ul>

          <div className="stack" style={{ marginTop: 12 }}>
            <label>
              Add someone to this shift
              <input
                list="sch-roster"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    add();
                  }
                }}
                placeholder="Pick or type a name, then Enter"
              />
              <datalist id="sch-roster">
                {roster.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </label>
            <label className="sch-line">
              <input type="checkbox" checked={off} onChange={(e) => setOff(e.target.checked)} />
              <span>Nobody works this shift that day (OFF)</span>
            </label>
          </div>

          <div className="row between" style={{ marginTop: 14 }}>
            <button type="button" className="ghost small" disabled={saving} onClick={() => save([], [], 'Cleared')}>
              Clear
            </button>
            <button className="primary" disabled={saving}>
              Save
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
