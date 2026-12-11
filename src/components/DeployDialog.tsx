import { useState } from 'react';
import { useApp } from '../context';
import { ConflictError } from '../lib/merge';
import { deleteDeploy, deployFields, OUTCOME_LABEL, outcomeClass, rescheduleDeploy, restoreDeploy, saveDeploy, setDeployOutcome, type DeployInput } from '../lib/ops';
import { needsResult } from '../lib/selectors';
import { fmtWib, todayWib } from '../lib/shift';
import { newId } from '../lib/storage';
import type { DB } from '../lib/types';
import ConflictDialog, { type Conflict } from './ConflictDialog';
import Modal, { ConfirmDialog } from './Modal';

type Result = 'success_note' | 'failed' | 'rescheduled' | 'canceled';

/** Add a deployment, or edit one and record how it went (success, success with note, failed, rescheduled, canceled). */
export default function DeployDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, now, me, mutate, toast, saving } = useApp();
  const isNew = id === 'new';
  // Chosen once, so a retry after a lost connection doesn't add it twice.
  const [rowId] = useState(() => (isNew ? newId() : id));
  const deploy = isNew ? undefined : db.deploys.find((d) => d.id === id);
  const [seenAt] = useState(deploy?.outcome_at);
  const deleted = deploy?.outcome === 'deleted';
  /** A teammate deleted it while this was open. */
  const gone = !isNew && (!deploy || (deleted && deploy.outcome_at !== seenAt));
  const [confirming, setConfirming] = useState(false);
  const [ref, setRef] = useState(deploy?.ref ?? '');
  const [email, setEmail] = useState(deploy?.email ?? '');
  const [execDate, setExecDate] = useState(deploy?.exec_date ?? todayWib(now));
  const [notes, setNotes] = useState(deploy?.notes ?? '');
  const [result, setResult] = useState<Result | null>(null);
  const [resultNote, setResultNote] = useState('');
  const [newDate, setNewDate] = useState('');
  const [changing, setChanging] = useState(false);

  const input = { ref, email, notes, exec_date: execDate };
  const valid = !gone && ref.trim() !== '' && execDate !== '';
  /** The values this form started from, and the result that was recorded then. */
  const [initial, setInitial] = useState<DeployInput>(() => (deploy ? deployFields(deploy) : input));
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const dirty =
    Object.entries(initial).some(([k, v]) => input[k as keyof typeof input] !== v) || (result !== null && (resultNote.trim() !== '' || newDate !== ''));
  // Stays while a result is being filled in, even if a teammate records one meanwhile (saving then asks).
  const showResultButtons = !!deploy && !deleted && (!deploy.outcome || changing || result !== null);

  /** Save the fields (so nothing typed is lost), then apply `then`, in one write. */
  const run = async (then: ((d: DB, seen?: string) => void) | null, msg: string, values = input, base = initial, seen = seenAt) => {
    if (!valid || saving) return;
    try {
      await mutate((d) => {
        saveDeploy(d, rowId, values, me, isNew ? undefined : base, seenAt);
        then?.(d, seen);
      });
      toast(msg);
      onClose();
    } catch (e) {
      if (!(e instanceof ConflictError)) return; // the error banner already shows it
      const { outcome, ...theirs } = e.theirs as Partial<DeployInput> & { outcome?: string };
      const nextBase = { ...base, ...theirs };
      const result = outcome !== undefined;
      setConflict({
        clashes: e.clashes,
        // without `seen`: their result has been looked at, so this one may replace it
        keepMine: () => (setInitial(nextBase), run(result && then ? (d) => then(d) : then, msg, values, nextBase, seen)),
        useTheirs: () => {
          const next = { ...values, ...theirs };
          setInitial(nextBase);
          setRef(next.ref);
          setEmail(next.email);
          setExecDate(next.exec_date);
          setNotes(next.notes);
          run(result ? null : then, result ? 'Saved' : msg, next, nextBase, seen);
        },
      });
    }
  };

  const resultReady = result === 'success_note' || result === 'failed' ? resultNote.trim() !== '' : result === 'rescheduled' ? newDate !== '' && newDate !== execDate : true;

  /** Save the fields, plus the result when one is filled in. */
  const saveAll = () => {
    if (!result || !showResultButtons) return run(null, isNew ? 'Deployment added' : 'Saved');
    if (!resultReady) return;
    run(
      (d, seen) => (result === 'rescheduled' ? rescheduleDeploy(d, rowId, newDate, resultNote, me) : setDeployOutcome(d, rowId, result, resultNote, me, seen)),
      result === 'rescheduled' ? 'Rescheduled' : 'Result saved',
    );
  };
  const unfinished = result !== null && showResultButtons && !resultReady;

  return (
    <>
    <Modal label={isNew ? 'New deployment' : 'Deployment'} dirty={dirty} onClose={onClose}>
      {(close) => (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveAll();
        }}
      >
        <div className="row between">
          <h2>{isNew ? 'New deployment' : 'Deployment'}</h2>
          <button type="button" className="ghost" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        {gone && !saving && <p className="banner warn">Someone deleted this deployment. Copy anything you still need before closing.</p>}
        <div className="stack">
          <label>
            CRQ / SR number *
            <input autoFocus className="mono" readOnly={saving} value={ref} onChange={(e) => setRef(e.target.value)} placeholder="CRQ000000012394 or SR…" />
          </label>
          <label>
            Related email
            <input readOnly={saving} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email subject" />
          </label>
          <label>
            Execution date *
            <input type="date" value={execDate} onChange={(e) => setExecDate(e.target.value)} />
          </label>
          <label>
            Additional notes
            <textarea rows={4} readOnly={saving} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything shift 2 and shift 3 need to know" />
          </label>
        </div>

        {deploy && (
          <div className="deploy-result">
            <div className="pending-label">Result</div>
            {deploy.outcome && (
              <p className="small" style={{ margin: '6px 0 0' }}>
                <span className={`status ${outcomeClass(deploy.outcome)}`}>{OUTCOME_LABEL[deploy.outcome]}</span>{' '}
                <span className="muted">
                  {deploy.outcome_by}, {fmtWib(deploy.outcome_at)}
                </span>
                {deploy.outcome_note && <span style={{ display: 'block', marginTop: 4 }}>{deploy.outcome_note}</span>}
              </p>
            )}
            {needsResult(deploy, now) && <p className="muted small" style={{ margin: '6px 0 0' }}>The date has passed. Record how it went.</p>}
            {deleted && !gone && (
              <button type="button" className="ghost small" disabled={saving} onClick={() => run((d) => restoreDeploy(d, rowId), 'Restored')}>
                Restore
              </button>
            )}
            {deploy.outcome && !deleted && !changing && (
              <button type="button" className="ghost small" onClick={() => setChanging(true)}>
                Change result
              </button>
            )}
            {showResultButtons && (
              <>
                <div className="result-btns">
                  <button type="button" disabled={!valid || saving} onClick={() => run((d, seen) => setDeployOutcome(d, rowId, 'success', '', me, seen), 'Marked as success')}>
                    Success
                  </button>
                  <button type="button" className={result === 'success_note' ? 'on' : ''} onClick={() => setResult('success_note')}>
                    Success with note
                  </button>
                  <button type="button" className={result === 'failed' ? 'on' : ''} onClick={() => setResult('failed')}>
                    Failed
                  </button>
                  <button type="button" className={result === 'rescheduled' ? 'on' : ''} onClick={() => setResult('rescheduled')}>
                    Rescheduled
                  </button>
                  <button type="button" className={result === 'canceled' ? 'on' : ''} onClick={() => setResult('canceled')}>
                    Canceled
                  </button>
                </div>
                {result && (
                  <div className="stack" style={{ marginTop: 10 }}>
                    {result === 'rescheduled' && (
                      <label>
                        New execution date *
                        <input type="date" min={todayWib(now)} value={newDate} onChange={(e) => setNewDate(e.target.value)} />
                      </label>
                    )}
                    <label>
                      {result === 'success_note' || result === 'failed' ? 'Note *' : 'Note (optional)'}
                      <textarea
                        rows={3}
                        readOnly={saving}
                        value={resultNote}
                        onChange={(e) => setResultNote(e.target.value)}
                        placeholder={result === 'rescheduled' ? 'Why it moved' : result === 'canceled' ? 'Why it was canceled' : result === 'failed' ? 'What went wrong, and what happens next' : 'What happened during the deployment'}
                      />
                    </label>
                    <div className="row end" style={{ marginTop: 0 }}>
                      <button type="button" className="ghost small" onClick={() => setResult(null)}>
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary small"
                        disabled={!valid || !resultReady || saving}
                        onClick={saveAll}
                      >
                        Save result
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        <div className="row">
          {deploy && !deleted && (
            <button type="button" className="ghost small danger" disabled={saving} onClick={() => setConfirming(true)}>
              Delete
            </button>
          )}
          <div className="spacer" />
          {unfinished && <span className="muted small">Finish the result above, or press its Cancel.</span>}
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!valid || saving || unfinished}>
            {saving ? (
              <>
                <span className="spinner" /> Saving…
              </>
            ) : isNew ? (
              'Add deployment'
            ) : (
              'Save'
            )}
          </button>
        </div>
      </form>
      )}
    </Modal>
    {confirming && (
      <ConfirmDialog
        title="Delete this deployment?"
        action="Delete"
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          setConfirming(false);
          mutate((d) => deleteDeploy(d, id, me)).then(
            () => {
              toast('Deleted');
              onClose();
            },
            () => {}, // the error is already shown
          );
        }}
      >
        <p>
          <strong>{deploy?.ref}</strong>
        </p>
        <p className="muted">It leaves the handover and moves to the Closed tab, marked as deleted by you.</p>
      </ConfirmDialog>
    )}
    {conflict && <ConflictDialog conflict={conflict} onClose={() => setConflict(null)} />}
    </>
  );
}
