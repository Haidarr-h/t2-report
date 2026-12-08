import { useRef } from 'react';
import { useApp } from '../context';
import { TABLES } from '../lib/types';
import { toCsv } from '../lib/csv';

export default function DataPage({ onDisconnect }: { onDisconnect: () => void }) {
  const { db, backend, reload, toast } = useApp();
  const fileInput = useRef<HTMLInputElement>(null);

  const download = () => {
    for (const key of Object.keys(TABLES) as (keyof typeof TABLES)[]) {
      const { file, cols } = TABLES[key];
      const blob = new Blob([toCsv(cols, db[key])], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file;
      a.click();
      URL.revokeObjectURL(a.href);
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const known = new Set(Object.values(TABLES).map((t) => t.file));
    let n = 0;
    for (const f of Array.from(files)) {
      if (!known.has(f.name)) continue;
      await backend.write(f.name, await f.text());
      n++;
    }
    await reload();
    toast(`${n} file dimuat`);
  };

  return (
    <div>
      <div className="page-head">
        <h1>Data</h1>
      </div>
      <section className="card">
        <h3>Penyimpanan</h3>
        {backend.kind === 'static' ? (
          <p className="banner warn">
            Data dimuat dari folder <code>data/</code> yang ikut di-deploy. Perubahan di sini hanya tersimpan di browser ini, tidak kembali ke repo dan tidak
            terlihat oleh orang lain. Untuk update data untuk semua orang: ubah <code>data/</code> lewat <code>npm run dev</code>, commit & push.
          </p>
        ) : backend.kind === 'server' ? (
          <p>
            CSV di folder <code>{backend.name}/</code> di repo, dibaca & ditulis langsung lewat <code>npm run dev</code>. File:{' '}
            {Object.values(TABLES).map((t) => <code key={t.file}>{t.file} </code>)}
          </p>
        ) : backend.kind === 'folder' ? (
          <p>
            CSV di folder <strong>{backend.name}</strong>. File: {Object.values(TABLES).map((t) => <code key={t.file}>{t.file} </code>)}
          </p>
        ) : (
          <p className="banner warn">
            Data hanya tersimpan di browser ini (tidak di-share ke tim). Download CSV untuk backup, atau ganti ke folder.
          </p>
        )}
        <p className="muted small">
          Setiap perubahan membaca ulang file dulu lalu menulis tabel yang berubah saja, jadi perubahan teman satu folder tidak tertimpa. Data juga di-refresh
          otomatis tiap 20 detik.
        </p>
        <div className="row wrap">
          <button onClick={download}>Download semua CSV</button>
          <button onClick={() => fileInput.current?.click()}>Upload CSV (timpa)</button>
          <input ref={fileInput} type="file" accept=".csv" multiple hidden onChange={(e) => upload(e.target.files)} />
          <div className="spacer" />
          {(backend.kind === 'folder' || backend.kind === 'browser') && (
            <button className="ghost" onClick={onDisconnect}>
              Ganti penyimpanan…
            </button>
          )}
        </div>
      </section>
      <section className="card">
        <h3>Ringkasan</h3>
        <p>
          {db.items.length} item · {db.notes.length} catatan · {db.handovers.length} handover · {db.tasks.length} task · {db.announcements.length} pengumuman
        </p>
      </section>
    </div>
  );
}
