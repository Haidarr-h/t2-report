import { useState } from 'react';
import { useApp } from '../context';
import { addTask, setTaskActive, toggleTask } from '../lib/ops';
import { activeTasks, taskDoneFor } from '../lib/selectors';
import { fmtWib, periodKey } from '../lib/shift';
import { CADENCE_LABEL, type Cadence } from '../lib/types';

export default function TasksPage() {
  const { db, me, shift, mutate } = useApp();
  const [name, setName] = useState('');
  const [cadence, setCadence] = useState<Cadence>('shift');
  const [link, setLink] = useState('');
  const tasks = activeTasks(db);

  return (
    <div>
      <div className="page-head">
        <h1>Recurring tasks</h1>
        <p className="muted">
          Status per periode: shift ini <span className="mono">{periodKey('shift', shift)}</span>, hari <span className="mono">{periodKey('daily', shift)}</span>, minggu{' '}
          <span className="mono">{periodKey('weekly', shift)}</span>.
        </p>
      </div>

      {(['shift', 'daily', 'weekly'] as Cadence[]).map((c) => {
        const list = tasks.filter((t) => t.cadence === c);
        if (!list.length) return null;
        return (
          <section key={c} className="card">
            <h3>{CADENCE_LABEL[c]}</h3>
            {list.map((t) => {
              const done = taskDoneFor(db, t, shift);
              return (
                <div key={t.id} className={`task ${done ? 'done' : ''}`}>
                  <label className="inline grow">
                    <input type="checkbox" checked={!!done} onChange={() => mutate((d) => toggleTask(d, t, shift, me))} />
                    <span>{t.name}</span>
                  </label>
                  {t.link && (
                    <a href={t.link} target="_blank" rel="noreferrer" className="link small">
                      link ↗
                    </a>
                  )}
                  {done && (
                    <span className="muted small">
                      {done.done_by}, {fmtWib(done.done_at)}
                    </span>
                  )}
                  <button
                    className="ghost small"
                    title="Hapus task"
                    onClick={() => confirm(`Hapus task "${t.name}"?`) && mutate((d) => setTaskActive(d, t.id, false))}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </section>
        );
      })}

      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          await mutate((d) => addTask(d, { name: name.trim(), cadence, link: link.trim() }));
          setName('');
          setLink('');
        }}
      >
        <h3>Tambah task</h3>
        <div className="row wrap">
          <input className="grow" placeholder="Nama task" value={name} onChange={(e) => setName(e.target.value)} />
          <select value={cadence} onChange={(e) => setCadence(e.target.value as Cadence)}>
            {(Object.keys(CADENCE_LABEL) as Cadence[]).map((c) => (
              <option key={c} value={c}>
                {CADENCE_LABEL[c]}
              </option>
            ))}
          </select>
          <input className="grow" placeholder="Link (opsional, mis. sheet)" value={link} onChange={(e) => setLink(e.target.value)} />
          <button className="primary" disabled={!name.trim()}>
            Tambah
          </button>
        </div>
      </form>
    </div>
  );
}
