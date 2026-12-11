import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { ConflictError } from '../lib/merge';
import { setExtra } from '../lib/ops';
import { fmtWib } from '../lib/shift';
import { EXTRA_ID } from '../lib/types';
import ConflictDialog, { type Conflict } from './ConflictDialog';
import { useWarnOnUnload } from './Modal';

/** One shared free-text page (CRQ, reminders, ...). It is appended to the HO text. */
export default function Notes() {
  const { db, me, mutate, saving, toast, setNotesDirty } = useApp();
  const saved = db.extras.find((e) => e.id === EXTRA_ID);
  const body = saved?.body ?? '';
  const [draft, setDraft] = useState(body);
  /** The saved text the draft started from. */
  const [start, setStart] = useState(body);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const dirty = draft !== start;
  const newer = dirty && body !== start && body !== draft;

  // Pick up changes made by someone else, but never overwrite what is being typed.
  useEffect(() => {
    if (body === start) return;
    if (draft === start) setDraft(body);
    if (draft === start || draft === body) setStart(body);
  }, [body, start, draft]);

  // Lets the app ask before leaving this page with unsaved text.
  useEffect(() => {
    setNotesDirty(dirty);
    return () => setNotesDirty(false);
  }, [dirty, setNotesDirty]);
  useWarnOnUnload(dirty);

  const save = async (base = start) => {
    try {
      await mutate((d) => setExtra(d, draft, me, base));
      const text = draft.replace(/\s+$/, ''); // same trimming as setExtra
      setStart(text);
      setDraft((d) => (d === draft ? text : d));
      toast('Notes saved');
    } catch (e) {
      if (!(e instanceof ConflictError)) return; // the error banner already shows it
      const theirs = e.theirs.body;
      setConflict({
        clashes: e.clashes,
        keepMine: () => save(theirs),
        useTheirs: () => {
          setStart(theirs);
          setDraft(theirs);
        },
      });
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
          <span className="muted small">{saved?.updated_at ? `Last saved by ${saved.updated_by || 'unknown'}, ${fmtWib(saved.updated_at)}` : 'Not saved yet'}{newer && '. That is newer than the text you started from: when you save, you can choose which one stays.'}</span>
          <div className="spacer" />
          {dirty && (
            <button className="ghost" onClick={() => (setDraft(body), setStart(body))} disabled={saving}>
              Discard
            </button>
          )}
          <button className="primary" onClick={() => save()} disabled={!dirty || saving}>
            Save notes
          </button>
        </div>
      </div>
      {conflict && <ConflictDialog conflict={conflict} onClose={() => setConflict(null)} />}
    </div>
  );
}
