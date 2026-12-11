// Browser tests: npm run test:browser            (all)
//                npm run test:browser popups     (only e2e/popups.test.mjs)
// They use the Microsoft Edge on this computer. Screenshots go to e2e/out.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const here = import.meta.dirname;
fs.mkdirSync(path.join(here, 'out'), { recursive: true });

// Never the settings in .env: these tests must not be able to touch the real Google Sheet.
delete process.env.VITE_GOOGLE_CLIENT_ID;
delete process.env.VITE_SHEET_ID;
const start = async (name, clientId, sheetId) => {
  const server = await createServer({
    root: path.dirname(here),
    envDir: here, // has no .env
    cacheDir: path.join(here, 'out', 'cache-' + name),
    server: { port: 0, host: '127.0.0.1' },
    logLevel: 'error',
    define: { 'import.meta.env.VITE_GOOGLE_CLIENT_ID': JSON.stringify(clientId), 'import.meta.env.VITE_SHEET_ID': JSON.stringify(sheetId) },
  });
  await server.listen();
  return server;
};
const demo = await start('demo', '', '');
const google = await start('google', 'CID', 'SHEET');
const url = (s) => `http://127.0.0.1:${s.httpServer.address().port}/`;

const only = process.argv.slice(2);
const files = fs.readdirSync(here).filter((f) => f.endsWith('.test.mjs') && (!only.length || only.some((o) => f.startsWith(o))));
const failed = [];
for (const f of files) {
  console.log('\n' + f);
  const code = await new Promise((done) =>
    spawn(process.execPath, [path.join(here, f)], { stdio: 'inherit', cwd: path.join(here, 'out'), env: { ...process.env, DEMO_URL: url(demo), GOOGLE_URL: url(google) } }).on('exit', done),
  );
  if (code !== 0) failed.push(f);
}
await Promise.all([demo.close(), google.close()]);
console.log(failed.length ? `\nFAILED: ${failed.join(', ')}` : files.length ? '\nAll browser tests passed' : '\nNo test file with that name');
process.exit(failed.length || !files.length ? 1 : 0);
