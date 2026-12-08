import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { addNote, closeItem, deleteNote, editItem, editNote, reopenItem } from '../lib/ops';
import { isStale, notesOf } from '../lib/selectors';
import { ago, fmtWib } from '../lib/shift';
import type { Note } from '../lib/types';
import { IconPencil, IconTrash } from './Icons';

export default function IssueDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, now, me, rememberMe, mutate, toast } = useApp();
  const item = db.items.find((i) => i.id === id);
  const [body, setBody] = useState('');
  const [by, setBy] = useState(me);
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(item?.subject ?? '');
  const [ticket, setTicket] = useState(item?.ticket_id ?? '');
  const [raisedBy, setRaisedBy] = useState(item?.raised_by ?? '');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!item) return null;
  const notes = notesOf(db, id);
  const closed = item.status === 'closed';
  const needName = !by.trim();

  const run = async (fn: Parameters<typeof mutate>[0], msg: string) => {
    await mutate(fn);
    rememberMe(by);
    toast(msg);
  };

  const submitUpdate = async () => {
    if (!body.trim() || needName) return;
    await run((d) => addNote(d, id, { author: by.trim(), body }), 'Update saved');
    setBody('');
  };

  return (
    <div className="overlay drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer">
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
                    disabled={!subject.trim() || needName}
                    title={needName ? 'Fill in your name under "By" first' : ''}
                    onClick={async () => {
                      await run((d) => editItem(d, id, { subject, ticket_id: ticket, raised_by: raisedBy }, by.trim()), 'Saved');
                      setEditing(false);
                    }}
                  >
                    Save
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
                  ) : (
                    <span className="pill open">Open</span>
                  )}
                  {isStale(item, now) && <span className="badge stale">No update &gt;48h</span>}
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
            <button className="ghost" onClick={onClose} aria-label="Close panel">
              ✕
            </button>
          </div>
        </div>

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
          <label className="inline">
            By
            <input className="name-input" value={by} onChange={(e) => setBy(e.target.value)} placeholder="Your name" />
          </label>
          <div className="spacer" />
          {closed ? (
            <button disabled={needName} onClick={() => run((d) => reopenItem(d, id, by.trim()), 'Issue reopened')}>
              Reopen issue
            </button>
          ) : (
            <>
              <button
                className="danger"
                disabled={needName}
                onClick={async () => {
                  if (!confirm('Close this issue?')) return;
                  // Save a typed update first so it isn't lost.
                  await run((d) => {
                    if (body.trim()) addNote(d, id, { author: by.trim(), body });
                    closeItem(d, id, by.trim());
                  }, 'Issue closed');
                  setBody('');
                }}
              >
                Close issue
              </button>
              <button className="primary" disabled={!body.trim() || needName} onClick={submitUpdate}>
                Save update
              </button>
            </>
          )}
        </div>
        {needName && <p className="muted small">Fill in your name under “By” so the timeline records who made the update.</p>}

        <h3>Timeline</h3>
        <ol className="timeline">
          {[...notes].reverse().map((n) => (
            <TimelineEntry
              key={n.id}
              note={n}
              editor={by.trim()}
              onSave={(patch) => run((d) => editNote(d, n.id, patch, by.trim()), 'Entry updated')}
              onDelete={() => run((d) => deleteNote(d, n.id), 'Entry deleted')}
            />
          ))}
        </ol>
      </aside>
    </div>
  );
}

interface EntryProps {
  note: Note;
  editor: string;
  onSave: (patch: { body: string; author: string }) => Promise<void>;
  onDelete: () => Promise<void>;
}

function TimelineEntry({ note: n, editor, onSave, onDelete }: EntryProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(n.body);
  const [author, setAuthor] = useState(n.author);
  const save = () => onSave({ body: draft, author }).then(() => setEditing(false));
  const editable = n.kind !== 'system';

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
        <div className="tl-editor">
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
              if (e.key === 'Escape') setEditing(false);
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && editor && draft.trim()) save();
            }}
          />
          <div className="row">
            {!editor && <span className="muted small">Fill in your name under “By” first.</span>}
            <div className="spacer" />
            <button className="ghost small" onClick={() => setEditing(false)}>
              Cancel
            </button>
            <button className="primary small" disabled={!editor || !draft.trim()} onClick={save}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <NoteBody body={n.body} />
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
