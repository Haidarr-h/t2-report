import { useState } from 'react';
import { useApp } from '../context';
import { parseTable } from '../lib/csv';
import { importRows } from '../lib/ops';
import { TABLES, type Item, type Note } from '../lib/types';

/**
 * One-time import of items.csv / notes.csv into the current store (the Google Sheet).
 * Rows whose id already exists are skipped, so running it twice is harmless.
 * Reached only via #import (not in the sidebar).
 */
export default function ImportCsv() {
  const { mutate, store } = useApp();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const run = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    setMsg('');
    try {
      let items: Item[] = [];
      let notes: Note[] = [];
      for (const f of Array.from(files)) {
        const text = await f.text();
        if (f.name === TABLES.items.file) items = parseTable<Item>(text, TABLES.items.cols);
        else if (f.name === TABLES.notes.file) notes = parseTable<Note>(text, TABLES.notes.cols);
      }
      if (!items.length && !notes.length) throw new Error('Pick items.csv and/or notes.csv.');
      let res = { items: 0, notes: 0 };
      await mutate((db) => {
        res = importRows(db, items, notes);
      });
      setMsg(`Imported ${res.items} issue(s) and ${res.notes} timeline entr${res.notes === 1 ? 'y' : 'ies'}. Rows that already existed were skipped.`);
    } catch (e) {
      setMsg(`Import failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="eyebrow">One-time setup</div>
      <h1 className="hero">Import CSV</h1>
      <p className="lede">
        Copy existing <code>items.csv</code> and <code>notes.csv</code> into the {store.kind === 'sheets' ? 'Google Sheet' : 'local storage'}. Existing rows are
        skipped, so it is safe to run again.
      </p>
      <div className="card">
        <label>
          Select both files
          <input type="file" accept=".csv" multiple disabled={busy} onChange={(e) => run(e.target.files)} />
        </label>
        {busy && <p className="muted">Importing…</p>}
        {msg && <p className={`banner ${msg.startsWith('Import failed') ? 'error inline-banner' : 'ok'}`}>{msg}</p>}
        <p className="muted small" style={{ marginTop: 14 }}>
          <a href="#work-items">← Back to work items</a>
        </p>
      </div>
    </div>
  );
}
