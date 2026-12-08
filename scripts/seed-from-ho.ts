/// <reference types="node" />
// Turn a handover (HO) text file into the app's CSV files, using the same parser as the Import tab.
//
//   npm run seed -- <ho.txt> [outDir=data] [--author Name]
//
// data/ is the folder `npm run dev` opens automatically.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseAnnouncements, parseHandoverText } from '../src/lib/importParser';
import { importAnnouncements, importItems } from '../src/lib/ops';
import { initStorage, mutateDB, type Backend } from '../src/lib/storage';

const args = process.argv.slice(2);
const authorIdx = args.indexOf('--author');
const author = authorIdx >= 0 ? args.splice(authorIdx, 2)[1] : 'import';
const [input, outArg = 'data'] = args;
if (!input) {
  console.error('Usage: npm run seed -- <ho.txt> [outDir] [--author Name]');
  process.exit(1);
}

const outDir = resolve(outArg);
mkdirSync(outDir, { recursive: true });
const backend: Backend = {
  kind: 'server',
  name: outDir,
  async read(file) {
    const p = join(outDir, file);
    return existsSync(p) ? readFileSync(p, 'utf8') : null;
  },
  async write(file, text) {
    writeFileSync(join(outDir, file), text);
  },
};

const text = readFileSync(input, 'utf8');
await initStorage(backend);
let res = { created: 0, updated: 0, notes: 0 };
let ann = 0;
await mutateDB(backend, (db) => {
  res = importItems(db, parseHandoverText(text), author);
  ann = importAnnouncements(db, parseAnnouncements(text), author);
});
console.log(`${outDir}: ${res.created} items created, ${res.updated} updated, ${res.notes} notes, ${ann} announcements`);
