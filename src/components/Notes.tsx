import { useEffect, useRef, useState } from 'react';
import { useApp } from '../context';
import { setExtra } from '../lib/ops';
import { fmtWib } from '../lib/shift';
import { EXTRA_ID } from '../lib/types';
import { useWarnOnUnload } from './Modal';

/** One shared free-text page (CRQ, reminders, ...). It is appended to the HO text. */
export default function Notes() {
  const { db, me, mutate, saving, toast, setNotesDirty } = useApp();
  const saved = db.extras.find((e) => e.id === EXTRA_ID);
  const body = saved?.body ?? '';
  const [draft, setDraft] = useState(body);
  const dirty = draft !== body;

  // Pick up changes made by someone else, but never overwrite what is being typed.
  const base = useRef(body);
  useEffect(() => {
    const was = base.current;
    base.current = body;
    setDraft((d) => (d === was ? body : d));
  }, [body]);

  // Lets the app ask before leaving this page with unsaved text.
  useEffect(() => {
    setNotesDirty(dirty);
    return () => setNotesDirty(false);
  }, [dirty, setNotesDirty]);
  useWarnOnUnload(dirty);

  const save = async () => {
    try {
      await mutate((d) => setExtra(d, draft, me));
      setDraft((d) => (d === draft ? draft.replace(/\s+$/, '') : d)); // same trimming as setExtra
      toast('Notes saved');
    } catch {
      /* the error banner already shows it */
    }
  };

  return (
    <div>
      <div className="eyebrow">Shared</div>
      <h1 className="hero">Notes</h1>
      <p className="lede">Anything for the handover that is not an issue: CRQ, reminders. It is added at the end of the HO text.</p>
      <div className="card">
        <textarea className="mono notes-box" rows={26} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write the extra handover notes here…" />
        <div className="row" style={{ marginTop: 12 }}>
          <span className="muted small">{saved?.updated_at ? `Last saved by ${saved.updated_by || 'unknown'}, ${fmtWib(saved.updated_at)}` : 'Not saved yet'}</span>
          <div className="spacer" />
          {dirty && (
            <button className="ghost" onClick={() => setDraft(body)} disabled={saving}>
              Discard
            </button>
          )}
          <button className="primary" onClick={save} disabled={!dirty || saving}>
            Save notes
          </button>
        </div>
      </div>
    </div>
  );
}
