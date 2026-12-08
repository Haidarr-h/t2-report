import { useEffect, useState } from 'react';
import { useApp } from '../context';
import { addNote, updateItem } from '../lib/ops';
import { notesOf } from '../lib/selectors';
import { ago, fmtWib } from '../lib/shift';
import { BUCKET_LABEL, BUCKETS, STATUS_LABEL, STATUSES, type Item, type NoteKind } from '../lib/types';
import { ItemBadges } from './Badges';

const QUICK: { kind: NoteKind; label: string; text: string; status?: Item['status'] }[] = [
  { kind: 'fu', label: 'Sudah FU email', text: 'Sudah FU email', status: 'waiting_app_owner' },
  { kind: 'reply', label: 'App owner membalas', text: 'App owner membalas: ' },
  { kind: 'answered', label: 'Pertanyaan dijawab', text: 'Pertanyaan sudah dijawab di email', status: 'waiting_app_owner' },
  { kind: 'crq', label: 'CRQ / MOP', text: 'CRQ ', status: 'waiting_deploy' },
  { kind: 'deploy', label: 'Deploy dijadwalkan', text: 'Deploy fixing dijadwalkan ', status: 'waiting_deploy' },
  { kind: 'note', label: 'Masih dipantau', text: 'Masih dipantau, belum ada alert baru', status: 'monitoring' },
];

const KIND_LABEL: Partial<Record<NoteKind, string>> = {
  fu: 'FU',
  reply: 'Reply',
  answered: 'Answered',
  crq: 'CRQ',
  deploy: 'Deploy',
  import: 'Import',
};

export default function ItemDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { db, me, now, mutate, toast } = useApp();
  const item = db.items.find((i) => i.id === id);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState<NoteKind>('note');
  const [nextStatus, setNextStatus] = useState<Item['status'] | ''>('');
  const [draft, setDraft] = useState<Partial<Item>>({});

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!item) return null;
  const notes = notesOf(db, id);
  const v = <K extends keyof Item>(k: K) => (draft[k] ?? item[k]) as string;
  const dirty = Object.entries(draft).some(([k, val]) => item[k as keyof Item] !== val);

  const save = (patch: Partial<Item>) => mutate((d) => updateItem(d, id, patch, me));
  const saveDraft = async () => {
    await save(draft);
    setDraft({});
    toast('Tersimpan');
  };

  const submitNote = async () => {
    if (!body.trim()) return;
    await mutate((d) => {
      addNote(d, id, { author: me, body, kind });
      if (nextStatus && nextStatus !== item.status) updateItem(d, id, { status: nextStatus }, me);
    });
    setBody('');
    setKind('note');
    setNextStatus('');
  };

  return (
    <div className="overlay drawer-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer">
        <div className="drawer-head">
          <div>
            <div className="muted small mono">{item.ticket_id || 'no ticket'}</div>
            <h2>
              {item.tag && <span className="tag">{item.tag}</span>} {item.title}
            </h2>
            <div className="badges">
              <ItemBadges item={item} now={now} />
              <span className="muted small">
                Last activity {ago(item.last_activity_at, now)} · dibuat {item.created_by}, {fmtWib(item.created_at)}
              </span>
            </div>
          </div>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="grid2 compact">
          <label>
            Status
            <select value={item.status} onChange={(e) => save({ status: e.target.value as Item['status'] })}>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Section
            <select value={item.bucket} onChange={(e) => save({ bucket: e.target.value as Item['bucket'] })}>
              {BUCKETS.map((b) => (
                <option key={b} value={b}>
                  {BUCKET_LABEL[b]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Waiting on
            <input value={v('waiting_on')} onChange={(e) => setDraft({ ...draft, waiting_on: e.target.value })} />
          </label>
          <label>
            PIC
            <input value={v('pic')} onChange={(e) => setDraft({ ...draft, pic: e.target.value })} />
          </label>
          <label>
            Due date
            <input type="date" value={v('due_date')} onChange={(e) => setDraft({ ...draft, due_date: e.target.value })} />
          </label>
          <label>
            Due note
            <input value={v('due_label')} onChange={(e) => setDraft({ ...draft, due_label: e.target.value })} placeholder="mis. deploy fix, CCB" />
          </label>
          <label>
            Ticket
            <input className="mono" value={v('ticket_id')} onChange={(e) => setDraft({ ...draft, ticket_id: e.target.value })} />
          </label>
          <label>
            Service
            <input value={v('service')} onChange={(e) => setDraft({ ...draft, service: e.target.value })} />
          </label>
          <label className="span2">
            Title
            <input value={v('title')} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label className="span2">
            Email subject
            <input value={v('email_subject')} onChange={(e) => setDraft({ ...draft, email_subject: e.target.value })} />
          </label>
        </div>
        {dirty && (
          <div className="row end">
            <button className="ghost small" onClick={() => setDraft({})}>
              Batal
            </button>
            <button className="primary small" onClick={saveDraft}>
              Simpan perubahan
            </button>
          </div>
        )}

        <h3>Tambah catatan</h3>
        <div className="quick">
          {QUICK.map((qk) => (
            <button
              key={qk.label}
              className={`chip ${kind === qk.kind && body.startsWith(qk.text.trim()) ? 'on' : ''}`}
              onClick={() => {
                setKind(qk.kind);
                setBody(qk.text);
                setNextStatus(qk.status ?? '');
              }}
            >
              {qk.label}
            </button>
          ))}
        </div>
        <textarea
          rows={3}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submitNote();
          }}
          placeholder="Apa yang terjadi? (Ctrl+Enter untuk simpan)"
        />
        <div className="row">
          <label className="inline">
            Ubah status ke
            <select value={nextStatus} onChange={(e) => setNextStatus(e.target.value as Item['status'] | '')}>
              <option value="">(tetap)</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <div className="spacer" />
          <button className="primary" disabled={!body.trim()} onClick={submitNote}>
            Simpan catatan
          </button>
        </div>
        <p className="muted small">
          Dicatat sebagai <strong>{me}</strong>, waktu & shift otomatis.
        </p>

        <h3>Timeline</h3>
        <ol className="timeline">
          {[...notes].reverse().map((n) => (
            <li key={n.id} className={`tl tl-${n.kind}`}>
              <div className="tl-head">
                <span className="mono">{fmtWib(n.created_at, n.date_precision)}</span>
                {n.kind !== 'import' && (
                  <>
                    <span className="shift">{n.shift}</span>
                    <strong>{n.author}</strong>
                  </>
                )}
                {KIND_LABEL[n.kind] && <span className="kind">{KIND_LABEL[n.kind]}</span>}
              </div>
              <div className="tl-body">{n.body}</div>
            </li>
          ))}
        </ol>
      </aside>
    </div>
  );
}
