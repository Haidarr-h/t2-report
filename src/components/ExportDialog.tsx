import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../context';
import { hoText, xlsxSheets } from '../lib/export';
import { todayWib } from '../lib/shift';
import { IconDownload } from './Icons';

/** Export the handover: copy the HO text, or download an Excel file. */
export default function ExportDialog({ onClose }: { onClose: () => void }) {
  const { db, now, toast } = useApp();
  const [perItem, setPerItem] = useState(3);
  const [closedSince, setClosedSince] = useState(todayWib(now).slice(0, 8) + '01');
  const [downloading, setDownloading] = useState(false);
  const text = useMemo(() => hoText(db, now, perItem), [db, now, perItem]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('HO text copied');
    } catch {
      toast('Could not copy. Select the text and copy it manually.');
    }
  };

  const download = async () => {
    setDownloading(true);
    try {
      // Loaded only when needed, so the library isn't in the main bundle.
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      const sheets = xlsxSheets(db, closedSince).map((s) => ({
        sheet: s.name,
        stickyRowsCount: 1,
        columns: s.widths.map((width) => ({ width })),
        data: [
          s.header.map((value) => ({ value, fontWeight: 'bold' as const })),
          ...s.rows.map((r) => r.map((value) => ({ value, wrap: true, alignVertical: 'top' as const }))),
        ],
      }));
      await writeXlsxFile(sheets).toFile(`HO_${todayWib(now)}.xlsx`);
      toast('Excel downloaded');
    } catch (e) {
      toast(`Could not create the Excel file: ${e instanceof Error ? e.message : e}`);
    } finally {
      setDownloading(false);
    }
  };

  const counts = {
    open: db.items.filter((i) => i.status === 'open').length,
    pending: db.items.filter((i) => i.status === 'pending').length,
  };

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card modal export-modal" role="dialog" aria-labelledby="export-title">
        <div className="row between">
          <h2 id="export-title">Export HO</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <p className="muted small">
          {counts.open} open and {counts.pending} pending issue(s), numbered oldest first.
        </p>

        <h3>HO text</h3>
        <div className="row wrap">
          <label className="inline">
            Updates per issue
            <select value={perItem} onChange={(e) => setPerItem(Number(e.target.value))}>
              <option value={1}>Latest 1</option>
              <option value={3}>Latest 3</option>
              <option value={0}>All</option>
            </select>
          </label>
          <div className="spacer" />
          <button className="primary" onClick={copy}>
            Copy text
          </button>
        </div>
        <textarea className="mono export-preview" readOnly rows={12} value={text} onFocus={(e) => e.target.select()} />

        <h3>Excel</h3>
        <p className="muted small">Sheets: HO, Pending, Closed and Timeline (every entry of those issues).</p>
        <div className="row wrap">
          <label className="inline">
            Closed issues since
            <input type="date" value={closedSince} onChange={(e) => setClosedSince(e.target.value)} />
          </label>
          <div className="spacer" />
          <button onClick={download} disabled={downloading}>
            {downloading ? (
              <>
                <span className="spinner" /> Preparing…
              </>
            ) : (
              <>
                <IconDownload size={16} /> Download .xlsx
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
