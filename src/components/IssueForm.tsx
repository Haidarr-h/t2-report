import { useState } from 'react';
import { useApp } from '../context';
import { createItem, findOpenByTicket } from '../lib/ops';
import Modal from './Modal';

const TICKET = /INCM-\d{8}-\d{8}/;

export default function IssueForm({ onClose }: { onClose: (id?: string) => void }) {
  const { db, me, mutate, toast, saving } = useApp();
  const [subject, setSubject] = useState('');
  const [ticket, setTicket] = useState('');
  const [raisedBy, setRaisedBy] = useState(me);

  const dup = findOpenByTicket(db, ticket);
  const valid = subject.trim() && raisedBy.trim();

  const dirty = subject.trim() !== '' || ticket.trim() !== '' || raisedBy !== me;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || saving) return;
    let id = '';
    await mutate((d) => {
      id = createItem(d, { subject, ticket_id: ticket, raised_by: raisedBy });
    });
    toast('Issue created');
    onClose(id);
  };

  return (
    <Modal label="New issue" dirty={dirty} onClose={() => onClose()}>
      {(close) => (
      <form onSubmit={submit}>
        <h2>New issue</h2>
        <p className="muted small">Paste the email subject — the INCM ticket number is picked up automatically.</p>
        <div className="stack">
          <label>
            Email subject *
            <input
              autoFocus
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                // Subjects usually contain the ticket number: fill it in if still empty.
                const t = e.target.value.match(TICKET)?.[0];
                if (t && !ticket) setTicket(t);
              }}
              placeholder="[Alert] High Disk Utilization 80% on … | INCM-…"
            />
          </label>
          <label>
            Ticket no.
            <input className="mono" value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="INCM-YYYYMMDD-NNNNNNNN" />
          </label>
          <label>
            Raised by *
            <input value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} placeholder="Your name" />
          </label>
        </div>
        {dup && (
          <p className="banner warn">
            This ticket is already on an open issue: <strong>{dup.subject}</strong>
          </p>
        )}
        <div className="row end">
          <button type="button" className="ghost" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={!valid || saving}>
            {saving ? (
              <>
                <span className="spinner" /> Creating…
              </>
            ) : (
              'Create issue'
            )}
          </button>
        </div>
      </form>
      )}
    </Modal>
  );
}
