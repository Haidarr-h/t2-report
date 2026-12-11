import { useState } from 'react';
import { useApp } from '../context';
import { isOffDay, peopleOn, ROTA_SHIFTS, sameName, weekOf } from '../lib/selectors';
import { fmtDate, fmtShortDate, shiftAt, todayWib } from '../lib/shift';

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const shiftDate = (d: string, weeks: number) => new Date(Date.parse(d + 'T00:00:00Z') + weeks * 7 * 86_400_000).toISOString().slice(0, 10);

/** Team schedule: who works which shift, week by week. The data lives in the sheet's `schedule` tab. */
export default function Schedule() {
  const { db, now, me } = useApp();
  const today = todayWib(now);
  const [anchor, setAnchor] = useState(today);
  const days = weekOf(anchor);
  const cur = shiftAt(now);
  const onNow = peopleOn(db, cur.date, cur.code);
  const mine = (n: string) => sameName(n, me);
  const dates = db.schedule.map((r) => r.date).sort();
  const hasData = dates.length > 0;

  return (
    <div>
      <div className="eyebrow">Team</div>
      <h1 className="hero">Team schedule</h1>
      <p className="lede">
        Who is on which shift. Now: <strong>{cur.code}</strong> {onNow.length ? onNow.join(', ') : 'no one listed'}. Edit the schedule in the sheet's <code>schedule</code> tab.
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
          <span className="muted small">
            {fmtShortDate(days[0])} – {fmtShortDate(days[6])}
            {hasData && ` · schedule covers ${fmtDate(dates[0])} – ${fmtDate(dates.at(-1)!)}`}
          </span>
        </div>

        {!hasData ? (
          <div className="panel-empty">No schedule yet. Paste the schedule rows into the sheet's “schedule” tab (columns id, date, shift, name).</div>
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
                      return (
                        <td key={d} className={d === today ? 'sch-today' : ''}>
                          {names.length ? (
                            names.map((n) => (
                              <div key={n} className={mine(n) ? 'sch-me' : ''}>
                                {n}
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
    </div>
  );
}
