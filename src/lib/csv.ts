// Minimal RFC 4180 CSV: quoted fields, escaped quotes, newlines inside quotes.

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const s = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(cols: readonly string[], rows: readonly object[]): string {
  const lines = [cols.join(',')];
  for (const r of rows) {
    const rec = r as Record<string, unknown>;
    lines.push(cols.map((c) => esc(String(rec[c] ?? ''))).join(','));
  }
  return lines.join('\n') + '\n';
}

/** Parse into objects keyed by the file's own header row; missing columns become ''. */
export function parseTable<T>(text: string, cols: readonly string[]): T[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  return body.map((r) => {
    const o: Record<string, string> = {};
    for (const c of cols) {
      const idx = header.indexOf(c);
      o[c] = idx >= 0 ? (r[idx] ?? '') : '';
    }
    return o as T;
  });
}
