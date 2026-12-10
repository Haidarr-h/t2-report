import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../context';
import { ackItem, addNote, closeItem, deleteNote, editItem, editNote, reopenItem, resumeItem, setPending } from '../lib/ops';
import { followUp, needsAck, notesOf } from '../lib/selectors';
import { ago, fmtDate, fmtWib, todayWib } from '../lib/shift';
import type { Note } from '../lib/types';
import { IconPencil, IconTrash } from './Icons';
import Modal, { DiscardDialog } from './Modal';

export default function IssueDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, now, me, mutate, toast, saving } = useApp();
  const [action, setAction] = useState<string | null>(null);
  const item = db.items.find((i) => i.id === id);
  const [body, setBody] = useState('');
  const by = me; // author = signed-in Google account
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(item?.subject ?? '');
  const [ticket, setTicket] = useState(item?.ticket_id ?? '');
  const [raisedBy, setRaisedBy] = useState(item?.raised_by ?? '');
  const [pendingForm, setPendingForm] = useState(false);
  const [reason, setReason] = useState('');
  const [remindAt, setRemindAt] = useState('');
  const [remindTime, setRemindTime] = useState('');
  const [quiet, setQuiet] = useState(false);

  /** Timeline entries being edited with unsaved changes. */
  const [dirtyEntries, setDirtyEntries] = useState<string[]>([]);
  const onEntryDirty = useCallback(
    (entry: string, d: boolean) => setDirtyEntries((list) => (d === list.includes(entry) ? list : d ? [...list, entry] : list.filter((x) => x !== entry))),
    [],
  );

  if (!item) return null;
  const notes = notesOf(db, id);
  const closed = item.status === 'closed';
  const pending = item.status === 'pending';
  const needName = !by.trim();
  const fu = followUp(item, now);
  const ack = needsAck(item, now);

  const dirty =
    body.trim() !== '' ||
    (editing && (subject !== item.subject || ticket !== item.ticket_id || raisedBy !== item.raised_by)) ||
    (pendingForm && (reason !== item.pending_reason || remindAt !== item.remind_at || remindTime !== item.remind_time || quiet !== (item.follow_up === 'none'))) ||
    dirtyEntries.length > 0;

  /** Run a change; `label` marks which button shows the spinner while it saves. */
  const run = async (fn: Parameters<typeof mutate>[0], msg: string, label = 'other') => {
    if (saving) return;
    setAction(label);
    try {
      await mutate(fn);
      toast(msg);
    } finally {
      setAction(null);
    }
  };
  const busy = (label: string, idle: string, working: string) =>
    action === label ? (
      <>
        <span className="spinner" /> {working}
      </>
    ) : (
      idle
    );

  const submitUpdate = async () => {
    if (!body.trim() || needName || saving) return;
    await run((d) => addNote(d, id, { author: by.trim(), body }), 'Update saved', 'update');
    setBody('');
  };

  const openPendingForm = () => {
    setReason(item.pending_reason);
    setRemindAt(item.remind_at);
    setRemindTime(item.remind_time);
    setQuiet(item.follow_up === 'none');
    setPendingForm(true);
  };

  const savePending = async () => {
    if (!reason.trim() || needName || saving) return;
    await run(
      (d) => {
        // Save a typed update first so it isn't lost.
        if (body.trim()) addNote(d, id, { author: by.trim(), body });
        setPending(d, id, { reason, remind_at: remindAt, remind_time: remindTime, quiet }, by.trim());
      },
      pending ? 'Pending updated' : 'Set to pending',
      'pending',
    );
    setBody('');
    setPendingForm(false);
  };

  return (
    <Modal label={item.subject} dirty={dirty} onClose={onClose} overlayClass="drawer-wrap" className="drawer">
      {(close) => (
      <>
        <div className="drawer-head">
          <div className="grow">
            {editing ? (
              <div className="stack">
                <label>
                  Email subject
                  <input value={subject} onChange={(e) => setSubject(e.target.value)} />
                </label>
                <label>
                  Ticket no.
                  <input className="mono" value={ticket} onChange={(e) => setTicket(e.target.value)} />
                </label>
                <label>
                  Raised by
                  <input value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} />
                </label>
                <div className="row">
                  <button className="ghost small" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                  <button
                    className="primary small"
                    disabled={!subject.trim() || needName || saving}
                    title={needName ? 'Sign in first' : ''}
                    onClick={async () => {
                      await run((d) => editItem(d, id, { subject, ticket_id: ticket, raised_by: raisedBy }, by.trim()), 'Saved', 'edit');
                      setEditing(false);
                    }}
                  >
                    {busy('edit', 'Save', 'Saving…')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="muted small mono">{item.ticket_id || 'no ticket'}</div>
                <h2>{item.subject}</h2>
                <div className="badges">
                  {closed ? (
                    <span className="pill closed">
                      Closed{item.closed_by && ` by ${item.closed_by}`}, {fmtWib(item.closed_at)}
                    </span>
                  ) : pending ? (
                    <span className="pill pending">Pending</span>
                  ) : (
                    <span className="pill open">Open</span>
                  )}
                  {fu === 'remind' && <span className="badge stale">Remind date reached</span>}
                  {fu === 'stale' && <span className="badge stale">No update &gt;48h</span>}
                  {ack && <span className="badge stale">Needs ack</span>}
                  <span className="muted small">
                    {item.raised_by ? `Raised by ${item.raised_by}, ` : 'Created '}
                    {fmtWib(item.created_at)} · last update {ago(item.last_activity_at, now)}
                  </span>
                </div>
              </>
            )}
          </div>
          <div className="head-actions">
            {!editing && (
              <button
                className="ghost small"
                onClick={() => {
                  setSubject(item.subject);
                  setTicket(item.ticket_id);
                  setRaisedBy(item.raised_by);
                  setEditing(true);
                }}
              >
                Edit
              </button>
            )}
            <button className="ghost" onClick={close} aria-label="Close panel">
              ✕
            </button>
          </div>
        </div>

        {item.status === 'open' && (
          <div className={`ack-box ${ack ? 'due' : ''}`}>
            <div className="grow">
              <div className="pending-label">Mailbox check</div>
              <div className="muted small">
                {item.acked_at ? `Last acked by ${item.acked_by || 'unknown'}, ${fmtWib(item.acked_at)}` : 'Never acked'}
                {ack ? '. Recheck the emails, then press Ack.' : '. Nothing to do until the next ack window.'}
              </div>
            </div>
            <button
              className={ack ? 'primary small' : 'ghost small'}
              disabled={!ack || needName || saving}
              title={needName ? 'Sign in first' : 'I rechecked the emails: nothing is waiting for an answer'}
              onClick={() => run((x) => ackItem(x, id, by.trim()), 'Acked', 'ack')}
            >
              {busy('ack', ack ? 'Ack' : 'Acked', 'Saving…')}
            </button>
          </div>
        )}

        {pending && !pendingForm && (
          <div className="pending-box">
            <div className="grow">
              <div className="pending-label">Waiting on</div>
              <div className="pending-reason">{item.pending_reason}</div>
              <div className="muted small">
                {[
                  item.remind_at && `Remind me at ${fmtDate(item.remind_at)}${item.remind_time && ` ${item.remind_time} WIB`}`,
                  item.follow_up === 'none' ? 'No follow-up (takedown)' : !item.remind_at && 'Follow up if no update for 48h',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
            <button className="ghost small" disabled={needName || saving} onClick={openPendingForm}>
              Change
            </button>
          </div>
        )}

        {pendingForm && (
          <div className="pending-box editing">
            <div className="stack grow">
              <label>
                Reason
                <input
                  autoFocus
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && savePending()}
                  placeholder="e.g. Wait app owner, waiting fix or deployment, vendor checking"
                />
              </label>
              <div className="remind-row">
                <label>
                  Remind me at (optional)
                  <input
                    type="date"
                    min={todayWib(now)}
                    value={remindAt}
                    onChange={(e) => {
                      setRemindAt(e.target.value);
                      if (!e.target.value) setRemindTime('');
                    }}
                  />
                </label>
                <label>
                  Time in WIB (optional)
                  <input type="time" disabled={!remindAt} value={remindTime} onChange={(e) => setRemindTime(e.target.value)} />
                </label>
              </div>
              <div className="muted small">
                From then on the issue shows up in “Needs follow-up” again, e.g. the day of the deployment. Without a time, it starts at 00:00.
              </div>
              <label className="inline check">
                <input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />
                No follow-up (takedown): don't flag it after 48h without an update
              </label>
              <div className="row">
                <div className="spacer" />
                <button className="ghost small" onClick={() => setPendingForm(false)}>
                  Cancel
                </button>
                <button className="primary small" disabled={!reason.trim() || needName || saving} onClick={savePending}>
                  {busy('pending', pending ? 'Save' : 'Set pending', 'Saving…')}
                </button>
              </div>
            </div>
          </div>
        )}

        {!closed && (
          <>
            <h3>Add update</h3>
            <textarea
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitUpdate();
              }}
              placeholder="e.g. Followed up with the app owner by email, waiting for reply (Ctrl+Enter to save)"
            />
          </>
        )}
        <div className="row wrap">
          <span className="muted small">
            Posting as <strong>{by}</strong>
          </span>
          <div className="spacer" />
          {closed ? (
            <button disabled={needName || saving} onClick={() => run((d) => reopenItem(d, id, by.trim()), 'Issue reopened', 'reopen')}>
              {busy('reopen', 'Reopen issue', 'Reopening…')}
            </button>
          ) : (
            <>
              {pending ? (
                <button disabled={needName || saving} onClick={() => run((d) => resumeItem(d, id, by.trim()), 'Back to open', 'resume')}>
                  {busy('resume', 'Back to open', 'Saving…')}
                </button>
              ) : (
                !pendingForm && (
                  <button disabled={needName || saving} onClick={openPendingForm}>
                    Set pending
                  </button>
                )
              )}
              <button
                className="danger"
                disabled={needName || saving}
                onClick={async () => {
                  if (!confirm('Close this issue?')) return;
                  // Save a typed update first so it isn't lost.
                  await run((d) => {
                    if (body.trim()) addNote(d, id, { author: by.trim(), body });
                    closeItem(d, id, by.trim());
                  }, 'Issue closed', 'close');
                  setBody('');
                }}
              >
                {busy('close', 'Close issue', 'Closing…')}
              </button>
              <button className="primary" disabled={!body.trim() || needName || saving} onClick={submitUpdate}>
                {busy('update', 'Save update', 'Saving…')}
              </button>
            </>
          )}
        </div>

        <h3>Timeline</h3>
        <ol className="timeline">
          {[...notes].reverse().map((n) => (
            <TimelineEntry
              key={n.id}
              note={n}
              editor={by.trim()}
              saving={saving}
              onDirty={onEntryDirty}
              onSave={(patch) => run((d) => editNote(d, n.id, patch, by.trim()), 'Entry updated')}
              onDelete={() => run((d) => deleteNote(d, n.id), 'Entry deleted')}
            />
          ))}
        </ol>
      </>
      )}
    </Modal>
  );
}

interface EntryProps {
  note: Note;
  editor: string;
  saving: boolean;
  onDirty: (id: string, dirty: boolean) => void;
  onSave: (patch: { body: string; author: string }) => Promise<void>;
  onDelete: () => Promise<void>;
}

function TimelineEntry({ note: n, editor, saving, onDirty, onSave, onDelete }: EntryProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(n.body);
  const [author, setAuthor] = useState(n.author);
  const save = () => onSave({ body: draft, author }).then(() => setEditing(false));
  const editable = n.kind !== 'system';
  const [asking, setAsking] = useState(false);
  const dirty = editing && (draft !== n.body || author !== n.author);

  useEffect(() => {
    onDirty(n.id, dirty);
    return () => onDirty(n.id, false);
  }, [n.id, dirty, onDirty]);

  /** Esc while editing an entry cancels the edit, not the whole panel. */
  const onEsc = (e: React.KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (dirty) setAsking(true);
    else setEditing(false);
  };

  return (
    <li className={`tl tl-${n.kind}`}>
      <div className="tl-head">
        <span className="mono">{fmtWib(n.created_at, n.date_precision)}</span>
        {n.kind === 'import' ? (
          <span className="source">{n.author && n.author !== 'import' ? n.author : 'Handover import'}</span>
        ) : (
          n.author && (
            <>
              {n.shift && <span className="shift">{n.shift}</span>}
              <strong>{n.author}</strong>
            </>
          )
        )}
        {n.edited_at && (
          <span className="edited" title={`Edited ${fmtWib(n.edited_at)}`}>
            edited by {n.edited_by}, {fmtWib(n.edited_at)}
          </span>
        )}
        {editable && !editing && (
          <span className="tl-actions">
            <button
              className="tl-edit"
              onClick={() => {
                setDraft(n.body);
                setAuthor(n.author);
                setEditing(true);
              }}
              aria-label="Edit entry"
              title="Edit entry"
            >
              <IconPencil size={13} />
            </button>
            <button
              className="tl-edit danger-icon"
              onClick={() => {
                const preview = n.body.length > 80 ? n.body.slice(0, 80) + '…' : n.body;
                if (confirm(`Delete this timeline entry?\n\n"${preview}"`)) onDelete();
              }}
              aria-label="Delete entry"
              title="Delete entry"
            >
              <IconTrash size={13} />
            </button>
          </span>
        )}
      </div>
      {editing ? (
        <div className="tl-editor" onKeyDown={onEsc}>
          <label className="inline tl-author">
            Written by
            <input value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Name" />
          </label>
          <textarea
            autoFocus
            rows={Math.min(8, Math.max(2, draft.split('\n').length + 1))}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && editor && draft.trim()) save();
            }}
          />
          <div className="row">
            
            <div className="spacer" />
            <button className="ghost small" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="primary small" disabled={!editor || !draft.trim() || saving} onClick={save}>
              {saving ? (
                <>
                  <span className="spinner" /> Saving…
                </>
              ) : (
                'Save'
              )}
            </button>
          </div>
        </div>
      ) : (
        <NoteBody body={n.body} />
      )}
      {asking && (
        <DiscardDialog
          onKeep={() => setAsking(false)}
          onDiscard={() => {
            setAsking(false);
            setEditing(false);
          }}
        />
      )}
    </li>
  );
}

const LONG = 320;

/** Long entries (e.g. full analyses from the incident report) start collapsed. */
function NoteBody({ body }: { body: string }) {
  const [open, setOpen] = useState(false);
  const long = body.length > LONG || body.split('\n').length > 6;
  return (
    <div className="tl-body-wrap">
      <div className={`tl-body ${long && !open ? 'clamped' : ''}`}>{body}</div>
      {long && (
        <button className="more-btn" onClick={() => setOpen(!open)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
}
