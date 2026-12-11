import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../context';
import { ConflictError, SaveStopped } from '../lib/merge';
import { ackItem, addUpdate, closeItem, deleteNote, detailsOf, DuplicateError, editItem, editNote, findOpenByTicket, pendingOf, sameTicket, reopenItem, resumeItem, setPending, splitRemind, type ItemDetails, type PendingInput } from '../lib/ops';
import { QUICK_UPDATES } from '../lib/quick';
import { followUp, needsAck, notesOf } from '../lib/selectors';
import { ago, fmtDate, fmtWib, todayWib } from '../lib/shift';
import { newId } from '../lib/storage';
import type { Item, Note } from '../lib/types';
import ConflictDialog, { type Conflict } from './ConflictDialog';
import { IconPencil, IconTrash } from './Icons';
import Modal, { ConfirmDialog, DiscardDialog } from './Modal';

export default function IssueDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, now, me, mutate, toast, saving } = useApp();
  const [action, setAction] = useState<string | null>(null);
  const item = db.items.find((i) => i.id === id);
  const [body, setBody] = useState('');
  // Kept until it's saved, so a retry after a lost connection doesn't add the update twice.
  const [draftId, setDraftId] = useState(newId);
  /** The values the edit / pending form started from. */
  const [editBase, setEditBase] = useState<ItemDetails>({ subject: '', ticket_id: '', raised_by: '' });
  const [pendingBase, setPendingBase] = useState<PendingInput>({ reason: '', remind_at: '' });
  const [conflict, setConflict] = useState<Conflict | null>(null);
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

  /** Entries whose edit box is open, as they were. If a teammate deletes one, its box stays so the text isn't lost. */
  const [editingNotes, setEditingNotes] = useState<Note[]>([]);
  const onEntryEditing = useCallback(
    (n: Note, on: boolean) =>
      setEditingNotes((list) => {
        const rest = list.filter((x) => x.id !== n.id);
        return on ? [...rest, n] : rest.length === list.length ? list : rest;
      }),
    [],
  );

  if (!item) return null;
  const saved = notesOf(db, id);
  const deletedNotes = editingNotes.filter((n) => !saved.some((x) => x.id === n.id));
  const notes = deletedNotes.length ? [...saved, ...deletedNotes].sort((a, b) => a.created_at.localeCompare(b.created_at)) : saved;
  const closed = item.status === 'closed';
  const pending = item.status === 'pending';
  const needName = !by.trim();
  const fu = followUp(item, now);
  const ack = needsAck(item, now);

  const dirty =
    body.trim() !== '' ||
    (editing && (subject !== editBase.subject || ticket !== editBase.ticket_id || raisedBy !== editBase.raised_by)) ||
    (pendingForm && (reason !== pendingBase.reason || remindAt !== pendingBase.remind_at || remindTime !== pendingBase.remind_time || quiet !== pendingBase.quiet)) ||
    dirtyEntries.length > 0;

  /** Run a change; `label` marks which button shows the spinner while it saves. */
  const run = async (fn: Parameters<typeof mutate>[0], msg: string, label = 'other') => {
    if (saving) throw new SaveStopped('Still saving.');
    setAction(label);
    try {
      await mutate(fn);
      toast(msg);
    } finally {
      setAction(null);
    }
  };
  /** Same, for buttons with nothing to do afterwards. A failed save is already shown. */
  const go = (...args: Parameters<typeof run>) => void run(...args).catch(() => {});
  const busy = (label: string, idle: string, working: string) =>
    action === label ? (
      <>
        <span className="spinner" /> {working}
      </>
    ) : (
      idle
    );

  const bodyBox = useRef<HTMLTextAreaElement>(null);
  /** Put a ready-made text in the update box (on its own line). It isn't saved yet, so it can still be changed. */
  const addQuick = (text: string) => {
    setBody((b) => (b.trim() ? `${b.trimEnd()}\n${text}` : text));
    bodyBox.current?.focus();
  };

  const [closing, setClosing] = useState(false);
  const closeIssue = async () => {
    setClosing(false);
    // Save a typed update first so it isn't lost.
    try {
      await run(
        (d) => {
          if (body.trim()) addUpdate(d, id, { id: draftId, author: by.trim(), body });
          closeItem(d, id, by.trim());
        },
        'Issue closed',
        'close',
      );
    } catch {
      return; // the error is already shown
    }
    clearSaved(body);
  };

  /** `text` was saved: take it out of the update box. Anything typed while it was saving stays. */
  const clearSaved = (text: string) => {
    setBody((b) => (b.startsWith(text) ? b.slice(text.length).trimStart() : b));
    setDraftId(newId());
  };

  const submitUpdate = async () => {
    if (!body.trim() || needName || saving) return;
    try {
      await run((d) => addUpdate(d, id, { id: draftId, author: by.trim(), body }), 'Update saved', 'update');
    } catch {
      return; // the error is already shown
    }
    clearSaved(body);
  };

  /** Another open issue already has the ticket number being saved. */
  const [sameAs, setSameAs] = useState<{ item: Item; saveAnyway: () => void } | null>(null);
  /** `known` = the issue with this ticket that the user has already been warned about. */
  const saveEdit = async (values: ItemDetails = { subject, ticket_id: ticket, raised_by: raisedBy }, base = editBase, known?: string) => {
    try {
      await run(
        (d) => {
          const other = sameTicket(values.ticket_id, base.ticket_id) ? undefined : findOpenByTicket(d, values.ticket_id, id);
          if (other && other.id !== known) throw new DuplicateError(other);
          editItem(d, id, values, by.trim(), base);
        },
        'Saved',
        'edit',
      );
      setEditing(false);
    } catch (e) {
      if (e instanceof DuplicateError) return setSameAs({ item: e.item, saveAnyway: () => saveEdit(values, base, e.item.id) });
      if (!(e instanceof ConflictError)) return; // the error banner already shows it
      const { theirs } = e;
      const nextBase = { ...base, ...theirs };
      const next = { ...values, ...theirs };
      setConflict({
        clashes: e.clashes,
        keepMine: () => (setEditBase(nextBase), saveEdit(values, nextBase, known)),
        useTheirs: () => {
          setEditBase(nextBase);
          setSubject(next.subject);
          setTicket(next.ticket_id);
          setRaisedBy(next.raised_by);
          saveEdit(next, nextBase, known);
        },
      });
    }
  };

  const openPendingForm = () => {
    setPendingBase(pendingOf(item));
    setReason(item.pending_reason);
    setRemindAt(item.remind_at);
    setRemindTime(item.remind_time);
    setQuiet(item.follow_up === 'none');
    setPendingForm(true);
  };

  const savePending = async (values: PendingInput = { reason, remind_at: remindAt, remind_time: remindTime, quiet }, base = pendingBase) => {
    if (!values.reason.trim() || needName || saving) return;
    try {
      await run(
        (d) => {
          // Save a typed update first so it isn't lost.
          if (body.trim()) addUpdate(d, id, { id: draftId, author: by.trim(), body });
          setPending(d, id, values, by.trim(), base);
        },
        pending ? 'Pending updated' : 'Set to pending',
        'pending',
      );
    } catch (e) {
      if (!(e instanceof ConflictError)) return; // the error banner already shows it
      const t = e.theirs;
      const theirs: Partial<PendingInput> = {
        ...(t.reason !== undefined && { reason: t.reason }),
        ...(t.remind !== undefined && splitRemind(t.remind)),
        ...(t.quiet !== undefined && { quiet: t.quiet === 'On' }),
      };
      const nextBase = { ...base, ...theirs };
      const next = { ...values, ...theirs };
      return setConflict({
        clashes: e.clashes,
        keepMine: () => (setPendingBase(nextBase), savePending(values, nextBase)),
        useTheirs: () => {
          setPendingBase(nextBase);
          setReason(next.reason);
          setRemindAt(next.remind_at);
          setRemindTime(next.remind_time ?? '');
          setQuiet(!!next.quiet);
          savePending(next, nextBase);
        },
      });
    }
    clearSaved(body);
    setPendingForm(false);
  };

  return (
    <>
    <Modal label={item.subject} dirty={dirty} onClose={onClose} overlayClass="drawer-wrap" className="drawer">
      {(close) => (
      <>
        <div className="drawer-head">
          <div className="grow">
            {editing ? (
              <div className="stack">
                <label>
                  Email subject
                  <input readOnly={saving} value={subject} onChange={(e) => setSubject(e.target.value)} />
                </label>
                <label>
                  Ticket no.
                  <input className="mono" readOnly={saving} value={ticket} onChange={(e) => setTicket(e.target.value)} />
                </label>
                <label>
                  Raised by
                  <input readOnly={saving} value={raisedBy} onChange={(e) => setRaisedBy(e.target.value)} />
                </label>
                <div className="row">
                  <button className="ghost small" onClick={() => setEditing(false)}>
                    Cancel
                  </button>
                  <button
                    className="primary small"
                    disabled={!subject.trim() || needName || saving}
                    title={needName ? 'Sign in first' : ''}
                    onClick={() => saveEdit()}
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
                  setEditBase(detailsOf(item));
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
              onClick={() => go((x) => ackItem(x, id, by.trim()), 'Acked', 'ack')}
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
                  readOnly={saving}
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
                <button className="primary small" disabled={!reason.trim() || needName || saving} onClick={() => savePending()}>
                  {busy('pending', pending ? 'Save' : 'Set pending', 'Saving…')}
                </button>
              </div>
            </div>
          </div>
        )}

        {(!closed || body.trim() !== '') && (
          <>
            <h3>Add update</h3>
            {closed && (
              <p className="banner warn" role="alert">
                This issue is closed. Your text is still here: reopen the issue to save it, or copy it before closing.
              </p>
            )}
            <textarea
              ref={bodyBox}
              aria-label="Add update"
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !closed) submitUpdate();
              }}
              placeholder="e.g. Followed up with the app owner by email, waiting for reply (Ctrl+Enter to save)"
            />
            {!closed && <div className="quick-updates" role="group" aria-label="Quick texts">
              {QUICK_UPDATES.map((t) => (
                <button key={t} type="button" onClick={() => addQuick(t)}>
                  {t}
                </button>
              ))}
            </div>}
          </>
        )}
        <div className="row wrap">
          <span className="muted small">
            Posting as <strong>{by}</strong>
          </span>
          <div className="spacer" />
          {closed ? (
            <button disabled={needName || saving} onClick={() => go((d) => reopenItem(d, id, by.trim()), 'Issue reopened', 'reopen')}>
              {busy('reopen', 'Reopen issue', 'Reopening…')}
            </button>
          ) : (
            <>
              {pending ? (
                <button disabled={needName || saving} onClick={() => go((d) => resumeItem(d, id, by.trim()), 'Back to open', 'resume')}>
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
                onClick={() => setClosing(true)}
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
              onSave={(patch, base) => run((d) => editNote(d, n.id, patch, by.trim(), base), 'Entry updated')}
              onDelete={() => go((d) => deleteNote(d, n.id, by.trim()), 'Entry deleted')}
              onEditing={onEntryEditing}
              locked={closed}
              gone={deletedNotes.includes(n)}
              onPost={closed ? undefined : (text, newNoteId) => run((d) => addUpdate(d, id, { id: newNoteId, author: by.trim(), body: text }), 'Update saved')}
            />
          ))}
        </ol>
      </>
      )}
    </Modal>
    {closing && (
      <ConfirmDialog title="Close this issue?" action="Close issue" onConfirm={closeIssue} onCancel={() => setClosing(false)}>
        <p className="confirm-subject">{item.subject}</p>
        <p className="muted">{body.trim() ? 'Your typed update is saved too. ' : ''}You can reopen it later.</p>
      </ConfirmDialog>
    )}
    {conflict && <ConflictDialog conflict={conflict} onClose={() => setConflict(null)} />}
    {sameAs && (
      <ConfirmDialog
        title="This ticket is already on another issue"
        action="Save anyway"
        tone="primary"
        cancel="Go back"
        onCancel={() => setSameAs(null)}
        onConfirm={() => {
          setSameAs(null);
          sameAs.saveAnyway();
        }}
      >
        <p className="confirm-subject">{sameAs.item.subject}</p>
        <p className="muted">Your change hasn't been saved yet.</p>
      </ConfirmDialog>
    )}
    </>
  );
}

type EntryText = { body: string; author: string };

interface EntryProps {
  note: Note;
  editor: string;
  saving: boolean;
  onDirty: (id: string, dirty: boolean) => void;
  onSave: (patch: EntryText, base: EntryText) => Promise<void>;
  onDelete: () => void;
  onEditing: (note: Note, on: boolean) => void;
  /** A teammate deleted it while it was being edited. */
  gone: boolean;
  /** The issue is closed: its timeline can't be changed. */
  locked: boolean;
  /** Add the text as a new update instead (not on a closed issue). */
  onPost?: (body: string, id: string) => Promise<void>;
}

function TimelineEntry({ note: n, editor, saving, onDirty, onSave, onDelete, onEditing, gone, locked, onPost }: EntryProps) {
  const [newNoteId] = useState(newId);
  const [confirming, setConfirming] = useState(false);
  const post = () =>
    onPost?.(draft, newNoteId).then(
      () => setEditing(false),
      () => {}, // the error is already shown
    );
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(n.body);
  const [author, setAuthor] = useState(n.author);
  /** The text the edit started from. */
  const [base, setBase] = useState<EntryText>({ body: n.body, author: n.author });
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const save = async (values: EntryText = { body: draft, author }, from = base) => {
    try {
      await onSave(values, from);
      setEditing(false);
    } catch (e) {
      if (!(e instanceof ConflictError)) return; // the error banner already shows it
      const nextBase = { ...from, ...e.theirs };
      const next = { ...values, ...e.theirs };
      setConflict({
        clashes: e.clashes,
        keepMine: () => (setBase(nextBase), save(values, nextBase)),
        useTheirs: () => {
          setBase(nextBase);
          setDraft(next.body);
          setAuthor(next.author);
          save(next, nextBase);
        },
      });
    }
  };
  const editable = n.kind !== 'system';
  const [asking, setAsking] = useState(false);
  const dirty = editing && (draft !== base.body || author !== base.author);

  useEffect(() => {
    onDirty(n.id, dirty);
    return () => onDirty(n.id, false);
  }, [n.id, dirty, onDirty]);

  useEffect(() => onEditing(n, editing), [n, editing, onEditing]);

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
        {editable && !editing && !locked && (
          <span className="tl-actions">
            <button
              className="tl-edit"
              onClick={() => {
                setBase({ body: n.body, author: n.author });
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
              onClick={() => setConfirming(true)}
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
          {gone && (
            <p className="banner warn" role="alert">
              Someone deleted this entry. Your text is still here: {onPost ? 'post it as a new update, or copy it before closing.' : 'copy it before closing.'}
            </p>
          )}
          {locked && !gone && (
            <p className="banner warn" role="alert">
              This issue was closed. Your text is still here: reopen the issue to save it, or copy it before closing.
            </p>
          )}
          {!gone && (
          <label className="inline tl-author">
            Written by
            <input readOnly={saving} value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Name" />
          </label>
          )}
          <textarea
            autoFocus
            readOnly={saving}
            rows={Math.min(8, Math.max(2, draft.split('\n').length + 1))}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && editor && draft.trim() && !locked) (gone ? post : save)();
            }}
          />
          <div className="row">
            
            <div className="spacer" />
            <button className="ghost small" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="primary small" disabled={!editor || !draft.trim() || saving || (gone ? !onPost : locked)} onClick={() => (gone ? post() : save())}>
              {saving ? (
                <>
                  <span className="spinner" /> Saving…
                </>
              ) : gone ? (
                'Post as new update'
              ) : (
                'Save'
              )}
            </button>
          </div>
        </div>
      ) : (
        <NoteBody body={n.body} />
      )}
      {conflict && <ConflictDialog conflict={conflict} onClose={() => setConflict(null)} />}
      {confirming && !locked && (
        <ConfirmDialog
          title="Delete this entry?"
          action="Delete"
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            onDelete();
          }}
        >
          <p className="confirm-preview">{n.body}</p>
          <p className="muted">This can't be undone. The timeline will show that you deleted it.</p>
        </ConfirmDialog>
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
