import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context';
import ScheduleDialog from './ScheduleDialog';
import { clearSchedule, generateNextWeek, importSchedule, parseScheduleCsv, removePerson } from '../lib/ops';
import { isOffDay, leaveOn, peopleOn, workingOn, ROTA_SHIFTS, rosterNames, shortName, weekOf } from '../lib/selectors';
import { fmtDate, fmtShortDate, shiftAt, todayWib } from '../lib/shift';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const shiftDate = (d: string, weeks: number) => new Date(Date.parse(d + 'T00:00:00Z') + weeks * 7 * 86_400_000).toISOString().slice(0, 10);

/** Returns a ref for a table cell and a `fits` test that measures real text width against that cell. Re-measures on resize. */
function useCellFit() {
  const cell = useRef<HTMLTableCellElement | null>(null);
  const [room, setRoom] = useState<{ width: number; font: string } | null>(null);
  const canvas = useRef<CanvasRenderingContext2D | null>(null);
  useEffect(() => {
    const el = cell.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      setRoom({ width: inner - 2, font: `${cs.fontSize} ${cs.fontFamily}` });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fits = useCallback(
    (s: string) => {
      if (!room) return s.length <= 20;
      canvas.current ??= document.createElement('canvas').getContext('2d');
      const ctx = canvas.current;
      if (!ctx) return s.length <= 20;
      ctx.font = room.font.replace(/^[\d.]+px/, '13px');
      return ctx.measureText(s).width <= room.width;
    },
    [room],
  );
  return { cell, fits };
}

/** Team schedule: who works which shift, week by week. The data lives in the sheet's `schedule` tab. */
export default function Schedule() {
  const { db, now, me, mutate, saving, toast } = useApp();
  const [edit, setEdit] = useState(false);
  const { cell: measureCell, fits } = useCellFit();
  const [cell, setCell] = useState<{ date: string; shift: string } | null>(null);
  const today = todayWib(now);
  const [anchor, setAnchor] = useState(today);
  const days = weekOf(anchor);
  const cur = shiftAt(now);
  const onNow = workingOn(db, cur.date, cur.code);
  const dates = db.schedule.map((r) => r.date).sort();
  const hasData = dates.length > 0;

  /** Fill the week after the one on screen by the rotation (S1 → S3 → S2 → S1). */
  const generate = async () => {
    const target = weekOf(shiftDate(anchor, 1));
    if (db.schedule.some((r) => target.includes(r.date) && ['S1', 'S2', 'S3'].includes(r.shift)) && !window.confirm(`Week of ${fmtShortDate(target[0])} already has a schedule. Replace it with the rotation from this week?`)) return;
    try {
      let to: string | null = null;
      await mutate((d) => {
        to = generateNextWeek(d, anchor, me);
      });
      if (to) {
        setAnchor(to);
        toast(`Week of ${fmtShortDate(to)} filled`);
      } else toast('This week has nobody on shifts 1–3, nothing to rotate');
    } catch {
      /* the error banner already shows it */
    }
  };

  /** Take someone out of the schedule from today on (earlier days stay as they were). */
  const remove = async () => {
    const who = window.prompt(`Remove from the schedule, from today (${fmtShortDate(today)}) on. Type the full name exactly:\n\n${rosterNames(db).join('\n')}`);
    const name = who?.trim();
    if (!name) return;
    const match = rosterNames(db).find((n) => n.toLowerCase() === name.toLowerCase());
    if (!match) return toast('No one with that name in the schedule');
    if (!window.confirm(`Remove ${match} from every shift from ${fmtShortDate(today)} on?`)) return;
    try {
      let n = 0;
      await mutate((d) => {
        n = removePerson(d, match, today);
      });
      toast(`${match} removed (${n} shift${n === 1 ? '' : 's'})`);
    } catch {
      /* the error banner already shows it */
    }
  };

  /** Delete the whole schedule, every week. It can't be undone from the app, so it asks first. */
  const clearAll = async () => {
    if (!db.schedule.length) return toast('The schedule is already empty');
    if (!window.confirm(`Delete the ENTIRE schedule (${db.schedule.length} rows, every week)?\n\nThis can't be undone from the app.`)) return;
    try {
      await mutate((d) => void clearSchedule(d));
      toast('Schedule cleared');
    } catch {
      /* the error banner already shows it */
    }
  };

  /** Add rows from a CSV file (columns date, shift, name). Existing rows are kept as they are. */
  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const rows = parseScheduleCsv(await file.text());
      if (!rows.length) return toast('No rows found in that file');
      let res: ReturnType<typeof importSchedule> | null = null;
      await mutate((d) => {
        res = importSchedule(d, rows, me);
      });
      const r = res!;
      toast(`${r.added} added, ${r.existing} already there${r.ignored ? `, ${r.ignored} skipped (not tracked)` : ''}${r.invalid ? `, ${r.invalid} invalid` : ''}`);
    } catch {
      /* the error banner already shows it */
    }
  };

  return (
    <div>
      <div className="eyebrow">Team</div>
      <h1 className="hero">Team schedule</h1>
      <p className="lede">
        Who is on which shift. Now: <strong>{cur.code}</strong> {onNow.length ? onNow.join(', ') : 'no one listed'}.
      </p>

      <div className="table-card">
        <div className="filter-row">
          <button className="small" onClick={() => setAnchor(shiftDate(anchor, -1))}>
            ← Prev
          </button>
          <button className="small" onClick={() => setAnchor(today)} disabled={days.includes(today)}>
            This week
          </button>
          <button className="small" onClick={() => setAnchor(shiftDate(anchor, 1))}>
            Next →
          </button>
          <div className="spacer" />
          {edit && (
            <button className="small" onClick={generate} disabled={saving} title="Everyone moves one step: S1 → S3 → S2 → S1">
              Generate next week
            </button>
          )}
          {edit && (
            <button className="small danger-text" onClick={clearAll} disabled={saving} title="Delete every schedule row, all weeks">
              Clear all
            </button>
          )}
          {edit && (
            <button className="small" onClick={remove} disabled={saving} title="Take a person out of the schedule from today on">
              Remove person
            </button>
          )}
          {edit && (
            <label className={`btn-like small ${saving ? 'disabled' : ''}`} title="CSV with columns date (YYYY-MM-DD), shift (S1, S2, S3, OFFICE) and name">
              Import CSV
              <input
                type="file"
                accept=".csv"
                hidden
                disabled={saving}
                onChange={(e) => {
                  importFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          <button className={edit ? 'primary small' : 'small'} onClick={() => setEdit(!edit)}>
            {edit ? 'Done' : 'Edit'}
          </button>
          <span className="muted small">
            {fmtShortDate(days[0])} – {fmtShortDate(days[6])}
            {hasData && ` · schedule covers ${fmtDate(dates[0])} – ${fmtDate(dates.at(-1)!)}`}
          </span>
        </div>

        {!hasData && !edit ? (
          <div className="panel-empty">No schedule yet. Press Edit, then pick people for each shift or use Import CSV.</div>
        ) : (
          <div className="table-wrap">
            <table className="table schedule-table">
              <thead>
                <tr>
                  <th>Shift</th>
                  {days.map((d, k) => (
                    <th key={d} className={d === today ? 'sch-today' : ''}>
                      {DAYS[k]} {fmtShortDate(d)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROTA_SHIFTS.map((s) => (
                  <tr key={s.code}>
                    <td>
                      <strong>{s.label}</strong>
                      <div className="muted small">{s.hours}</div>
                    </td>
                    {days.map((d) => {
                      const names = peopleOn(db, d, s.code);
                      const away = leaveOn(db, d, s.code);
                      return (
                        <td
                          key={d}
                          ref={s.code === ROTA_SHIFTS[0].code && d === days[0] ? measureCell : undefined}
                          className={`${d === today ? 'sch-today' : ''} ${edit ? 'sch-edit' : ''}`}
                          onClick={edit ? () => setCell({ date: d, shift: s.code }) : undefined}
                          title={edit ? 'Click to change' : undefined}
                        >
                          {names.length ? (
                            names.map((n) => (
                              <div key={n} className={away.includes(n) ? 'sch-leave' : undefined} title={away.includes(n) ? `${n} (on leave)` : n}>
                                {shortName(n, fits)}
                              </div>
                            ))
                          ) : (
                            <span className="muted">{isOffDay(db, d, s.code) ? 'OFF' : '–'}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {cell && <ScheduleDialog date={cell.date} shift={cell.shift} onClose={() => setCell(null)} />}
    </div>
  );
}
