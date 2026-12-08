import { useState } from 'react';
import { useApp } from '../context';
import { addAnnouncement, archiveAnnouncement } from '../lib/ops';
import { activeAnnouncements } from '../lib/selectors';
import { fmtShortDate, fmtWib } from '../lib/shift';

export default function AnnouncementsPage() {
  const { db, me, now, mutate } = useApp();
  const [body, setBody] = useState('');
  const [expires, setExpires] = useState('');
  const list = activeAnnouncements(db, now);

  return (
    <div>
      <div className="page-head">
        <h1>Announcements</h1>
        <p className="muted">Tampil di atas Board dan ikut di teks HO sampai tanggal expiry (atau diarsipkan).</p>
      </div>

      <form
        className="card"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!body.trim()) return;
          await mutate((d) => addAnnouncement(d, { body: body.trim(), expires_at: expires, author: me }));
          setBody('');
          setExpires('');
        }}
      >
        <textarea rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="mis. Aware akan ada project NARU (Natal Tahun Baru)" />
        <div className="row">
          <label className="inline">
            Berlaku sampai
            <input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </label>
          <div className="spacer" />
          <button className="primary" disabled={!body.trim()}>
            Tambah
          </button>
        </div>
      </form>

      {list.map((a) => (
        <div key={a.id} className="card ann-card">
          <div className="grow">
            <div>🚨 {a.body}</div>
            <div className="muted small">
              {a.author}, {fmtWib(a.created_at)}
              {a.expires_at ? ` · s/d ${fmtShortDate(a.expires_at)}` : ' · tanpa expiry'}
            </div>
          </div>
          <button className="ghost small" onClick={() => mutate((d) => archiveAnnouncement(d, a.id))}>
            Arsipkan
          </button>
        </div>
      ))}
      {list.length === 0 && <div className="empty">Tidak ada pengumuman aktif.</div>}
    </div>
  );
}
