import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { TABLES } from './src/lib/types';

// The data folder the app reads and writes (CSV files). Override with T2_DATA_DIR=...
const DATA_DIR = path.resolve(process.env.T2_DATA_DIR ?? 'data');
const FILES = new Set(Object.values(TABLES).map((t) => t.file));

/**
 * Tiny file API on the dev/preview server so the app opens the repo's data/ folder automatically:
 *   GET /api/info          -> { dir }
 *   GET /api/files/<name>  -> CSV text (404 when the file doesn't exist yet)
 *   PUT /api/files/<name>  -> overwrite the CSV (only the known table files are allowed)
 */
function csvFolderApi(): Plugin {
  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const url = req.url ?? '';
    if (url === '/api/info') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ dir: path.relative(process.cwd(), DATA_DIR) || '.' }));
    }
    const m = url.match(/^\/api\/files\/([\w.-]+)$/);
    if (!m) return next();
    const file = m[1];
    if (!FILES.has(file)) {
      res.statusCode = 404;
      return res.end();
    }
    const p = path.join(DATA_DIR, file);

    if (req.method === 'GET') {
      if (!fs.existsSync(p)) {
        res.statusCode = 404;
        return res.end();
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.end(fs.readFileSync(p));
    }

    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        try {
          fs.mkdirSync(DATA_DIR, { recursive: true });
          const tmp = `${p}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, Buffer.concat(chunks));
          fs.renameSync(tmp, p); // atomic replace: readers never see a half-written file
          res.statusCode = 204;
        } catch (e) {
          res.statusCode = 500;
          res.write(String(e));
        }
        res.end();
      });
      return;
    }

    res.statusCode = 405;
    res.end();
  };

  return {
    name: 't2-csv-folder-api',
    configureServer: (server) => void server.middlewares.use(handler),
    configurePreviewServer: (server) => void server.middlewares.use(handler),
    // Static builds (Netlify) have no server: ship data/*.csv as /data/*.csv so the app can load them.
    generateBundle() {
      for (const file of FILES) {
        const p = path.join(DATA_DIR, file);
        if (fs.existsSync(p)) this.emitFile({ type: 'asset', fileName: `data/${file}`, source: fs.readFileSync(p, 'utf8') });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), csvFolderApi()],
  server: {
    port: 5173,
    watch: { ignored: ['**/data/**'] },
  },
});
