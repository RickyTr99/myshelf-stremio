// The editor's built files (web/dist) under /ui. Unknown paths get index.html: routing happens in the browser.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifyReply } from 'fastify';

// src/ui/static.ts and dist/ui/static.js are both two levels below the project root.
const ROOT = fileURLToPath(new URL('../../web/dist/', import.meta.url));

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function send(reply: FastifyReply, file: string) {
  const ext = path.extname(file);
  // Files in assets/ carry a content hash in their name; everything else must be checked every time.
  const immutable = file.startsWith(path.join(ROOT, 'assets') + path.sep);
  reply.header('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
  reply.header('X-Content-Type-Options', 'nosniff');
  reply.header('Referrer-Policy', 'no-referrer');
  if (ext === '.html') {
    reply.header('X-Frame-Options', 'DENY');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' https://image.tmdb.org data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
  }
  return reply.type(TYPES[ext] ?? 'application/octet-stream').send(fs.createReadStream(file));
}

function sendIndex(reply: FastifyReply) {
  const index = path.join(ROOT, 'index.html');
  if (!fs.existsSync(index)) return reply.code(503).type('text/plain; charset=utf-8').send('Editor not built: run "npm run build:web".\n');
  return send(reply, index);
}

export function staticRoutes(app: FastifyInstance): void {
  // With ignoreTrailingSlash this route gets both "/ui" and "/ui/": only the first is redirected (relative asset
  // URLs need the slash), the second is the editor's start page.
  app.get('/ui', async (req, reply) => {
    if (!req.url.startsWith('/ui/')) return reply.redirect('/ui/');
    return sendIndex(reply);
  });
  app.get<{ Params: { '*': string } }>('/ui/*', async (req, reply) => {
    let rel: string;
    try {
      rel = decodeURIComponent(req.params['*'] || '');
    } catch {
      return reply.code(400).send({ error: 'bad path' });
    }
    const file = path.normalize(path.join(ROOT, rel));
    if (file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(reply, file);
    // A missing asset is a real 404; anything else is a page of the editor.
    if (rel.startsWith('assets/')) return reply.code(404).send({ error: 'not found' });
    return sendIndex(reply);
  });
}
