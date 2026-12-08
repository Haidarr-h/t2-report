import { useEffect, useState } from 'react';
import { folderSupported, kvGet } from '../lib/storage';

interface Props {
  onFolder: (reuse: boolean) => void;
  onBrowser: () => void;
  error: string;
}

export default function Setup({ onFolder, onBrowser, error }: Props) {
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const mode = await kvGet<string>('mode');
      if (mode === 'browser') return onBrowser();
      const dir = await kvGet<{ name: string }>('dir');
      if (dir) setSaved(dir.name);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="setup">
      <div className="card setup-card">
        <h1>T2 Handover</h1>
        <p className="muted">
          Data disimpan sebagai file CSV di folder yang kamu pilih. Taruh folder di drive yang di-sync (OneDrive / Google
          Drive for desktop) supaya satu tim pakai data yang sama.
        </p>

        {folderSupported ? (
          <div className="stack">
            {saved && (
              <button className="primary" onClick={() => onFolder(true)}>
                Buka lagi folder “{saved}”
              </button>
            )}
            <button className={saved ? '' : 'primary'} onClick={() => onFolder(false)}>
              {saved ? 'Pilih folder lain…' : 'Pilih folder data…'}
            </button>
          </div>
        ) : (
          <p className="banner warn">
            Browser ini tidak mendukung akses folder. Pakai Chrome atau Edge untuk menyimpan ke folder CSV.
          </p>
        )}

        <div className="divider">atau</div>
        <button className="ghost" onClick={onBrowser}>
          Coba dulu di browser ini saja (data tidak di-share)
        </button>
        {error && <p className="banner error">{error}</p>}
      </div>
    </div>
  );
}
