import { useState } from 'react';
import { useApp } from '../context';
import { createItem, findOpenMatch } from '../lib/ops';
import { BUCKET_LABEL, BUCKETS, STATUS_LABEL, STATUSES, TAGS, type Bucket, type Status } from '../lib/types';

export default function ItemForm({ onClose }: { onClose: (id?: string) => void }) {
  const { db, me, mutate, toast } = useApp();
  const [f, setF] = useState({
    ticket_id: '',
    tag: '',
    title: '',
    service: '',
    status: 'need_action' as Status,
    bucket: 'active' as Bucket,
    waiting_on: '',
    pic: me,
    email_subject: '',
    due_date: '',
    due_label: '',
  });
  const [note, setNote] = useState('');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const dup = findOpenMatch(db, f.ticket_id.trim(), f.title);

  // Paste a full email subject into Title: pull out [Tag] and INCM-… automatically.
  const onTitlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text');
    const ticket = text.match(/INCM-\d{8}-\d{8}/)?.[0];
    const tag = text.match(/^\s*\[([^\]]+)\]/)?.[1];
    if (!ticket && !tag) return;
    e.preventDefault();
    const title = text
      .replace(/^\s*\[[^\]]+\]\s*/, '')
      .replace(/INCM-\d{8}-\d{8}/, '')
      .replace(/Incident Ticket/gi, '')
      .replace(/[\s|—–-]+$/g, '')
      .trim();
    setF({ ...f, title, ticket_id: ticket ?? f.ticket_id, tag: tag ?? f.tag, email_subject: text.trim() });
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) return;
    let id = '';
    await mutate((d) => {
      id = createItem(d, { ...f, ticket_id: f.ticket_id.trim() }, me, note);
    });
    toast('Item dibuat');
    onClose(id);
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="card modal" onSubmit={submit}>
        <h2>Item baru</h2>
        <p className="muted small">Tip: paste subject email lengkap ke Title — tag dan INCM terisi otomatis.</p>
        <div className="grid2">
          <label className="span2">
            Title *
            <input autoFocus value={f.title} onChange={set('title')} onPaste={onTitlePaste} placeholder="[Alert] High Disk Utilization … | INCM-…" />
          </label>
          <label>
            Ticket
            <input value={f.ticket_id} onChange={set('ticket_id')} placeholder="INCM-YYYYMMDD-NNNNNNNN" className="mono" />
          </label>
          <label>
            Tag
            <input list="tags" value={f.tag} onChange={set('tag')} />
            <datalist id="tags">
              {TAGS.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </label>
          <label>
            Service / namespace
            <input value={f.service} onChange={set('service')} />
          </label>
          <label>
            PIC
            <input value={f.pic} onChange={set('pic')} />
          </label>
          <label>
            Status
            <select value={f.status} onChange={set('status')}>
              {STATUSES.filter((s) => s !== 'closed').map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Section
            <select value={f.bucket} onChange={set('bucket')}>
              {BUCKETS.map((b) => (
                <option key={b} value={b}>
                  {BUCKET_LABEL[b]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Waiting on (siapa)
            <input value={f.waiting_on} onChange={set('waiting_on')} placeholder="mis. app owner / WCT / T3" />
          </label>
          <label>
            Due date
            <input type="date" value={f.due_date} onChange={set('due_date')} />
          </label>
          <label className="span2">
            Email subject
            <input value={f.email_subject} onChange={set('email_subject')} />
          </label>
          <label className="span2">
            Catatan pertama
            <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
        </div>
        {dup && (
          <p className="banner warn">
            Sudah ada item terbuka yang sama: <strong>{dup.title}</strong>. Lebih baik tambahkan catatan ke item itu.
          </p>
        )}
        <div className="row end">
          <button type="button" className="ghost" onClick={() => onClose()}>
            Batal
          </button>
          <button className="primary" disabled={!f.title.trim()}>
            Simpan
          </button>
        </div>
      </form>
    </div>
  );
}
