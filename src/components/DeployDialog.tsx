import { useState } from 'react';
import { useApp } from '../context';
import { deleteDeploy, rescheduleDeploy, saveDeploy, setDeployOutcome } from '../lib/ops';
import { needsResult } from '../lib/selectors';
import { fmtWib, todayWib } from '../lib/shift';
import { OUTCOME_LABEL } from './Deploys';
import Modal from './Modal';

type Result = 'success_note' | 'rescheduled' | 'canceled';

/** Add a deployment, or edit one and record how it went (success, success with note, rescheduled, canceled). */
export default function DeployDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, now, me, mutate, toast, saving } = useApp();
  const deploy = id === 'new' ? undefined : db.deploys.find((d) => d.id === id);
  const [ref, setRef] = useState(deploy?.ref ?? '');
  const [email, setEmail] = useState(deploy?.email ?? '');
  const [execDate, setExecDate] = useState(deploy?.exec_date ?? todayWib(now));
  const [notes, setNotes] = useState(deploy?.notes ?? '');
  const [result, setResult] = useState<Result | null>(null);
  const [resultNote, setResultNote] = useState('');
  const [newDate, setNewDate] = useState('');
  const [changing, setChanging] = useState(false);

  const input = { ref, email, notes, exec_date: execDate };
  const valid = ref.trim() !== '' && execDate !== '';
  const [initial] = useState(input);
  const dirty =
    Object.entries(initial).some(([k, v]) => input[k as keyof typeof input] !== v) || (result !== null && (resultNote.trim() !== '' || newDate !== ''));
  const showResultButtons = !!deploy && (!deploy.outcome || changing);

  /** Save the fields (so nothing typed is lost), then apply `then`, in one write. */
  const run = async (then: ((d: Parameters<Parameters<typeof mutate>[0]>[0], rowId: string) => void) | null, msg: string) => {
    if (!valid || saving) return;
    try {
      await mutate((d) => {
        const rowId = saveDeploy(d, deploy ? id : null, input, me);
        then?.(d, rowId);
      });
      toast(msg);
      onClose();
    } catch {
      /* the error banner already shows it */
    }
  };

  const resultReady = result === 'success_note' ? resultNote.trim() !== '' : result === 'rescheduled' ? newDate !== '' && newDate !== execDate : true;

  return (
    <Modal label={deploy ? 'Deployment' : 'New deployment'} dirty={dirty} onClose={onClose}>
      {(close) => (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(null, deploy ? 'Saved' : 'Deployment added');
        }}
      >
        <div className="row between">
          <h2>{deploy ? 'Deployment' : 'New deployment'}</h2>
          <button type="button" className="ghost" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="stack">
          <label>
            CRQ / SR number *
            <input autoFocus className="mono" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="CRQ000000012394 or SR…" />
          </label>
          <label>
            Related email
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email subject" />
          </label>
          <label>
            Execution date *
            <input type="date" value={execDate} onChange={(e) => setExecDate(e.target.value)} />
          </label>
          <label>
            Additional notes
            <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Anything shift 2 and shift 3 need to know" />
          </label>
        </div>

        {deploy && (
          <div className="deploy-result">
            <div className="pending-label">Result</div>
            {deploy.outcome && (
              <p className="small" style={{ margin: '6px 0 0' }}>
                <span className={`status ${deploy.outcome === 'canceled' ? 's-closed' : 's-ok'}`}>{OUTCOME_LABEL[deploy.outcome]}</span>{' '}
                <span className="muted">
                  {deploy.outcome_by}, {fmtWib(deploy.outcome_at)}
                </span>
                {deploy.outcome_note && <span style={{ display: 'block', marginTop: 4 }}>{deploy.outcome_note}</span>}
              </p>
            )}
            {needsResult(deploy, now) && <p className="muted small" style={{ margin: '6px 0 0' }}>The date has passed. Record how it went.</p>}
            {deploy.outcome && !changing && (
              <button type="button" className="ghost small" onClick={() => setChanging(true)}>
                Change result
              </button>
            )}
            {showResultButtons && (
              <>
                <div className="result-btns">
                  <button type="button" disabled={!valid || saving} onClick={() => run((d, rowId) => setDeployOutcome(d, rowId, 'success', '', me), 'Marked as success')}>
                    Success
                  </button>
                  <button type="button" className={result === 'success_note' ? 'on' : ''} onClick={() => setResult('success_note')}>
                    Success with note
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
                      {result === 'success_note' ? 'Note *' : 'Note (optional)'}
                      <textarea
                        rows={3}
                        value={resultNote}
                        onChange={(e) => setResultNote(e.target.value)}
                        placeholder={result === 'rescheduled' ? 'Why it moved' : result === 'canceled' ? 'Why it was canceled' : 'What happened during the deployment'}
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
                        onClick={() =>
                          run(
                            (d, rowId) =>
                              result === 'rescheduled'
                                ? rescheduleDeploy(d, rowId, newDate, resultNote, me)
                                : setDeployOutcome(d, rowId, result, resultNote, me),
                            result === 'rescheduled' ? 'Rescheduled' : 'Result saved',
                          )
                        }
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
          {deploy && (
            <button
              type="button"
              className="ghost small danger"
              disabled={saving}
              onClick={() => {
                if (!window.confirm('Delete this deployment? This cannot be undone.')) return;
                mutate((d) => deleteDeploy(d, id)).then(() => {
                  toast('Deleted');
                  onClose();
                });
              }}
            >
              Delete
            </button>
          )}
          <div className="spacer" />
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!valid || saving}>
            {saving ? (
              <>
                <span className="spinner" /> Saving…
              </>
            ) : deploy ? (
              'Save'
            ) : (
              'Add deployment'
            )}
          </button>
        </div>
      </form>
      )}
    </Modal>
  );
}
