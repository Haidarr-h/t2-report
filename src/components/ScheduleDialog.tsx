import { useState } from 'react';
import { useApp } from '../context';
import { setShiftPeople } from '../lib/ops';
import { isOffDay, peopleOn, ROTA_SHIFTS, rosterNames } from '../lib/selectors';
import { fmtDate } from '../lib/shift';
import Modal from './Modal';

/** Choose who works one shift on one day (or mark it OFF / clear it). */
export default function ScheduleDialog({ date, shift, onClose }: { date: string; shift: string; onClose: () => void }) {
  const { db, me, mutate, toast, saving } = useApp();
  const info = ROTA_SHIFTS.find((s) => s.code === shift)!;
  const [initial] = useState(() => peopleOn(db, date, shift));
  const [picked, setPicked] = useState<string[]>(initial);
  const [off, setOff] = useState(() => isOffDay(db, date, shift));
  const [added, setAdded] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const roster = [...new Set([...rosterNames(db), ...added])].sort((a, b) => a.localeCompare(b));

  /** Where else a person already works that day (another shift = probably a mistake). */
  const elsewhere = (n: string) => ROTA_SHIFTS.filter((s) => s.code !== shift && peopleOn(db, date, s.code).includes(n)).map((s) => s.label);
  const clash = picked.filter((n) => elsewhere(n).length);
  const dirty = off !== isOffDay(db, date, shift) || picked.join('|') !== initial.join('|') || draft.trim() !== '';

  const toggle = (n: string) => {
    setOff(false);
    setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));
  };
  const addName = () => {
    const n = draft.trim().replace(/\s+/g, ' ');
    if (!n || n.toUpperCase() === 'OFF') return;
    const known = roster.find((r) => r.toLowerCase() === n.toLowerCase()) ?? n;
    if (!roster.includes(known)) setAdded((a) => [...a, known]);
    setPicked((p) => (p.includes(known) ? p : [...p, known]));
    setOff(false);
    setDraft('');
  };

  const save = async (names: string[], msg: string) => {
    if (saving) return;
    try {
      await mutate((d) => setShiftPeople(d, date, shift, names, me));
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
            if (draft.trim()) return addName();
            save(off ? ['OFF'] : picked, 'Schedule saved');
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
          <p className="muted small">{fmtDate(date)}</p>

          <div className="stack">
            <div className="sch-picker">
              {roster.map((n) => (
                <label key={n} className="inline sch-pick">
                  <input type="checkbox" checked={picked.includes(n)} onChange={() => toggle(n)} /> {n}
                  {picked.includes(n) && elsewhere(n).length > 0 && <span className="badge stale">also {elsewhere(n).join(', ')}</span>}
                </label>
              ))}
            </div>
            <label>
              Add a name
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    addName();
                  }
                }}
                placeholder="Full name, then Enter"
              />
            </label>
            <label className="inline">
              <input type="checkbox" checked={off} onChange={(e) => (setOff(e.target.checked), e.target.checked && setPicked([]))} /> Nobody works this shift that day (OFF)
            </label>
            {clash.length > 0 && <p className="muted small">{clash.join(', ')} already work(s) another shift that day.</p>}
          </div>

          <div className="row between" style={{ marginTop: 14 }}>
            <button type="button" className="ghost small" disabled={saving} onClick={() => save([], 'Cleared')}>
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
