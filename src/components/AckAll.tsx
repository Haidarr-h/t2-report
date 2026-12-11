import { useState } from 'react';
import { useApp } from '../context';
import { ackAll } from '../lib/ops';
import { needsAck } from '../lib/selectors';
import { ConfirmDialog } from './Modal';

/** Ack every open issue still needing one, in a single save. Asks first: only press it after rechecking all the emails. */
export default function AckAllButton() {
  const { db, now, me, mutate, saving, toast } = useApp();
  const count = db.items.filter((i) => needsAck(i, now)).length;
  const [asking, setAsking] = useState(false);
  if (!count) return null;

  const run = async () => {
    setAsking(false);
    try {
      let n = 0;
      await mutate((d) => {
        n = ackAll(d, me);
      });
      toast(`${n} issue(s) acked`);
    } catch {
      /* the error banner already shows it */
    }
  };

  return (
    <>
      <button className="primary small" onClick={() => setAsking(true)} disabled={saving}>
        Ack all ({count})
      </button>
      {asking && (
        <ConfirmDialog title={`Ack all ${count} open issue(s)?`} action="Ack all" tone="primary" onConfirm={run} onCancel={() => setAsking(false)}>
          <p className="muted">Only do this after you have rechecked the emails of every one of them.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
