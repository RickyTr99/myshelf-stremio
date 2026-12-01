// The editor's built files (web/dist) at the root of the server, next to the addon routes (/<token>/…). Any other
// page-like GET (no file extension, not /api) gets index.html: routing happens in the browser.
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
      "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
    );
  }
  return reply.type(TYPES[ext] ?? 'application/octet-stream').send(fs.createReadStream(file));
}

function sendIndex(reply: FastifyReply) {
  const index = path.join(ROOT, 'index.html');
  if (!fs.existsSync(index)) return reply.code(503).type('text/plain; charset=utf-8').send('Editor not built: run "npm run build:web".\n');
  return send(reply, index);
}

// Served at /ui/sw.js, where the editor lived before: browsers that installed it there replace the old service
// worker with this one, which removes itself and its cache, then reloads the page (redirected to the new address).
const RETIRED_SW = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url);
})()));
`;

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'not found' });

export function staticRoutes(app: FastifyInstance): void {
  app.get('/', async (_req, reply) => sendIndex(reply));

  // Old address of the editor: /ui/<page> → /<page>.
  app.get('/ui/sw.js', async (_req, reply) =>
    reply.type('text/javascript; charset=utf-8').header('Cache-Control', 'no-cache').send(RETIRED_SW),
  );
  app.get('/ui', async (_req, reply) => reply.redirect('/', 301));
  app.get<{ Params: { '*': string } }>('/ui/*', async (req, reply) => {
    const q = req.url.indexOf('?');
    return reply.redirect(`/${req.params['*']}${q >= 0 ? req.url.slice(q) : ''}`, 301);
  });

  // Files of the editor, then its pages. Everything else (API, addon paths, missing files) is a JSON 404.
  app.setNotFoundHandler(async (req, reply) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return notFound(reply);
    let rel: string;
    try {
      rel = decodeURIComponent(req.url.split('?')[0]!).replace(/^\/+/, '');
    } catch {
      return reply.code(400).send({ error: 'bad path' });
    }
    // API, OAuth and discovery paths never get the editor's page (clients would read HTML as metadata).
    if (/^(api|oauth|mcp|\.well-known)(\/|$)/.test(rel)) return notFound(reply);
    const file = path.normalize(path.join(ROOT, rel));
    if (file.startsWith(ROOT) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(reply, file);
    if (/\.[a-z0-9]+$/i.test(rel)) return notFound(reply);
    return sendIndex(reply);
  });
}
