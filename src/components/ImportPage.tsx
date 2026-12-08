import { useState } from 'react';
import { useApp } from '../context';
import { parseAnnouncements, parseHandoverText } from '../lib/importParser';
import { findOpenMatch, importAnnouncements, importItems, type ParsedItem } from '../lib/ops';
import { fmtShortDate } from '../lib/shift';
import { BUCKET_LABEL, BUCKETS, STATUS_LABEL, STATUSES, type Bucket, type Status } from '../lib/types';

export default function ImportPage() {
  const { db, me, mutate, toast } = useApp();
  const [text, setText] = useState('');
  const [parsed, setParsed] = useState<ParsedItem[] | null>(null);
  const [anns, setAnns] = useState<{ body: string; include: boolean }[]>([]);

  const parse = () => {
    const items = parseHandoverText(text).map((p) => ({ ...p, matchId: findOpenMatch(db, p.ticket_id, p.title)?.id }));
    setParsed(items);
    setAnns(parseAnnouncements(text).map((body) => ({ body, include: true })));
  };
  const patch = (key: string, p: Partial<ParsedItem>) => setParsed((cur) => cur!.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const commit = async () => {
    if (!parsed) return;
    let res = { created: 0, updated: 0, notes: 0 };
    let a = 0;
    await mutate((d) => {
      res = importItems(d, parsed, me);
      a = importAnnouncements(d, anns.filter((x) => x.include).map((x) => x.body), me);
    });
    toast(`Import: ${res.created} item baru, ${res.updated} di-update, ${res.notes} catatan, ${a} pengumuman`);
    setParsed(null);
    setText('');
    location.hash = 'board';
  };

  return (
    <div>
      <div className="page-head">
        <h1>Import dari teks HO</h1>
        <p className="muted">
          Paste pesan HO yang sekarang. Bagian <code>Reminder/Standstill/Pending</code> → Standstill, bagian <code>HO</code> → Active. Baris
          bernomor jadi item, baris <code>&gt;</code> jadi catatan. Tanggal seperti <code>8/12:</code> atau <code>07 Des |</code> dibaca otomatis.
          Item dengan INCM/judul yang sama akan ditambah catatannya saja (tidak dobel).
        </p>
      </div>

      {!parsed ? (
        <div className="card">
          <textarea rows={18} className="mono" value={text} onChange={(e) => setText(e.target.value)} placeholder={'HO Shift 3 ke Shift 1 :\n\nReminder/Standstill/Pending :\n\n1. [Alert] … | INCM-…\n> 8/12: sudah fu\n\nHO :\n\n1. …'} />
          <div className="row end">
            <button className="primary" disabled={!text.trim()} onClick={parse}>
              Parse
            </button>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="row">
            <h3>
              {parsed.filter((p) => p.include).length} dari {parsed.length} item akan diimport
            </h3>
            <div className="spacer" />
            <button className="ghost" onClick={() => setParsed(null)}>
              Kembali
            </button>
            <button className="primary" onClick={commit} disabled={!parsed.some((p) => p.include) && !anns.some((a) => a.include)}>
              Import
            </button>
          </div>
          {parsed.length === 0 && <p className="muted">Tidak ada item yang terbaca. Pastikan ada header “HO :” atau “Reminder/Standstill/Pending :”.</p>}
          <div className="import-list">
            {parsed.map((p) => (
              <div key={p.key} className={`imp ${p.include ? '' : 'off'}`}>
                <input type="checkbox" checked={p.include} onChange={(e) => patch(p.key, { include: e.target.checked })} />
                <div className="grow">
                  <div>
                    {p.tag && <span className="tag">{p.tag}</span>} <input className="inline-edit" value={p.title} onChange={(e) => patch(p.key, { title: e.target.value })} />
                  </div>
                  <div className="muted small">
                    <span className="mono">{p.ticket_id || 'no ticket'}</span> · {p.notes.length} catatan
                    {p.notes.some((n) => n.date) && ` · terakhir bertanggal ${fmtShortDate([...p.notes].reverse().find((n) => n.date)!.date!)}`}
                    {p.matchId && <span className="badge soft">sudah ada → tambah catatan</span>}
                  </div>
                </div>
                <select value={p.bucket} onChange={(e) => patch(p.key, { bucket: e.target.value as Bucket })}>
                  {BUCKETS.map((b) => (
                    <option key={b} value={b}>
                      {BUCKET_LABEL[b]}
                    </option>
                  ))}
                </select>
                <select value={p.status} onChange={(e) => patch(p.key, { status: e.target.value as Status })}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          {anns.length > 0 && (
            <>
              <h3>Pengumuman (baris 🚨)</h3>
              <div className="import-list">
                {anns.map((a, idx) => (
                  <label key={idx} className={`imp inline ${a.include ? '' : 'off'}`}>
                    <input type="checkbox" checked={a.include} onChange={(e) => setAnns(anns.map((x, j) => (j === idx ? { ...x, include: e.target.checked } : x)))} />
                    <span className="grow">🚨 {a.body}</span>
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
