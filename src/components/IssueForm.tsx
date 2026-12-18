import { useState } from 'react';
import { useApp } from '../context';
import { createItem, DuplicateError, findClosedByTicket, findOpenByTicket, reopenItem } from '../lib/ops';
import { extractTicket, parseEmailSnippet, type IssuePrefill } from '../lib/quickParse';
import { fmtWib } from '../lib/shift';
import { newId } from '../lib/storage';
import type { Item } from '../lib/types';
import Modal from './Modal';

export default function IssueForm({ onClose, initial }: { onClose: (id?: string) => void; initial?: Partial<IssuePrefill> }) {
  const { db, me, mutate, toast, saving } = useApp();
  const initSub = initial?.subject ?? '';
  const [subject, setSubject] = useState(initSub);
  const [ticket, setTicket] = useState(() => initial?.ticket || extractTicket(initSub));
  const [raisedBy, setRaisedBy] = useState(() => initial?.raisedBy || me);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');

  // Chosen once, so a retry after a lost connection doesn't add it twice.
  const [rowId] = useState(newId);
  /** A teammate added the same ticket just before this was saved. */
  const [clash, setClash] = useState<Item | null>(null);

  const found = findOpenByTicket(db, ticket);
  const dup = found?.id === rowId ? undefined : found;
  const closed = dup ? undefined : findClosedByTicket(db, ticket);
  const valid = subject.trim() && raisedBy.trim();

  const dirty = subject.trim() !== '' || ticket.trim() !== '' || raisedBy !== me || pasteText.trim() !== '';

  const applyPaste = (raw: string) => {
    setPasteText(raw);
    if (!raw.trim()) return;
    const parsed = parseEmailSnippet(raw);
    if (parsed.subject) setSubject(parsed.subject);
    if (parsed.ticket) setTicket(parsed.ticket);
    if (parsed.raisedBy) setRaisedBy(parsed.raisedBy);
    setPasteOpen(false);
    setPasteText('');
  };

  /** `knownDup` = the issue with this ticket that the user has already been warned about. */
  const submit = async (knownDup?: string) => {
    if (!valid || saving) return;
    try {
      await mutate((d) => {
        const other = findOpenByTicket(d, ticket);
        if (other && other.id !== rowId && other.id !== knownDup) throw new DuplicateError(other);
        createItem(d, { id: rowId, subject, ticket_id: ticket, raised_by: raisedBy, author: me });
      });
    } catch (e) {
      if (e instanceof DuplicateError) setClash(e.item);
      return; // anything else: the error banner already shows it
    }
    toast('Issue created');
    onClose(rowId);
  };

  const reopen = async (id: string) => {
    try {
      await mutate((d) => reopenItem(d, id, me));
    } catch {
      return; // the error is already shown
    }
    toast('Issue reopened');
    onClose(id);
  };

  return (
    <>
    <Modal label="New issue" dirty={dirty} onClose={() => onClose()}>
      {(close) => (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit(dup?.id);
        }}
      >
        <div className="row" style={{ alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h2 style={{ margin: 0 }}>New issue</h2>
          <button type="button" className="ghost small" disabled={saving} onClick={() => setPasteOpen((v) => !v)}>
            {pasteOpen ? 'Hide paste' : 'Paste WA / email'}
          </button>
        </div>
        {pasteOpen && (
          <label className="stack" style={{ marginTop: 8 }}>
            <span className="muted small">Paste pesan dari grup WA HO-EMAIL atau header email:</span>
            <textarea
              rows={3}
              value={pasteText}
              onChange={(e) => applyPaste(e.target.value)}
              placeholder={'*1. Nama L2* | 14/12 10:15\n*Subject:* [Alert] ... | INCM-20261214-00001234'}
            />
          </label>
        )}
        <p className="muted small">Paste the email subject — the ticket number is picked up automatically.</p>
        <div className="stack">
          <label>
            Email subject *
            <input
              autoFocus={!pasteOpen}
              readOnly={saving}
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                // Subjects usually contain the ticket number: fill it in if still empty.
                const t = extractTicket(e.target.value);
                if (t && !ticket) setTicket(t);
              }}
              placeholder="[Alert] High Disk Utilization 80% on … | INCM-…"
            />
          </label>
          <label>
            Ticket no.
            <input className="mono" readOnly={saving} value={ticket} onChange={(e) => setTicket(e.target.value)} placeholder="INCM-YYYYMMDD-NNNNNNNN" />
          </label>
          <label>
            Raised by *
            <input readOnly={saving} value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} placeholder="Your name" />
          </label>
        </div>
        {dup && (
          <div className="banner warn closed-dup">
            <span className="grow">
              This ticket is already on an open issue: <strong>{dup.subject}</strong>
            </span>
            <button type="button" className="small" disabled={saving} onClick={() => onClose(dup.id)}>
              Open issue
            </button>
          </div>
        )}
        {closed && (
          <div className="banner warn closed-dup">
            <span className="grow">
              This ticket was closed{closed.closed_by && ` by ${closed.closed_by}`}, {fmtWib(closed.closed_at)}: <strong>{closed.subject}</strong>
            </span>
            <button type="button" className="small" disabled={saving} onClick={() => reopen(closed.id)}>
              Reopen it instead
            </button>
          </div>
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
    {clash && (
      <Modal label="This ticket was already added" role="alertdialog" className="card modal confirm-modal" onClose={() => setClash(null)}>
        {(close) => (
          <>
            <h2>This ticket was already added</h2>
            <p>
              <strong>{clash.subject}</strong>
              {clash.raised_by && <span className="muted">, raised by {clash.raised_by}</span>}
            </p>
            <p className="muted">Your issue hasn't been saved. Opening theirs discards what you typed.</p>
            <div className="row end wrap">
              <button type="button" className="ghost" autoFocus onClick={close}>
                Go back
              </button>
              <button
                type="button"
                onClick={() => {
                  setClash(null);
                  submit(clash.id);
                }}
              >
                Add anyway
              </button>
              <button type="button" className="primary" onClick={() => onClose(clash.id)}>
                Open theirs
              </button>
            </div>
          </>
        )}
      </Modal>
    )}
    </>
  );
}
