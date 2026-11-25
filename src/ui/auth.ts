// Editor login: one password (UI_PASSWORD), a signed session cookie, no user accounts.
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.ts';
import { getSetting, setSetting } from '../db.ts';
import { log } from '../log.ts';

const COOKIE = 'myshelf_session';
const SESSION_DAYS = 30;
// Failed logins per client address: after MAX_FAILS the address waits LOCK_MS.
const MAX_FAILS = 10;
const LOCK_MS = 15 * 60_000;

const fails = new Map<string, { n: number; until: number }>();

/** HMAC key, created once and kept in the database: sessions survive restarts. */
function secret(): Buffer {
  let s = getSetting('session_secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('base64url');
    setSetting('session_secret', s);
  }
  return Buffer.from(s, 'base64url');
}

// The password takes part in the signature: changing UI_PASSWORD logs everyone out.
const sign = (expires: number) =>
  crypto.createHmac('sha256', secret()).update(`${expires}:${config.uiPassword}`).digest('base64url');

function safeEqual(a: string, b: string): boolean {
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

function readCookie(req: FastifyRequest, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return undefined;
}

export const editorEnabled = () => config.uiPassword.length > 0;

export function isAuthenticated(req: FastifyRequest): boolean {
  if (!editorEnabled()) return false;
  const v = readCookie(req, COOKIE);
  const [exp, sig] = v?.split('.') ?? [];
  const expires = Number(exp);
  return Boolean(sig) && Number.isFinite(expires) && expires > Date.now() && safeEqual(sig!, sign(expires));
}

function setCookie(req: FastifyRequest, reply: FastifyReply, value: string, maxAge: number): void {
  const secure = req.protocol === 'https' ? '; Secure' : '';
  reply.header('Set-Cookie', `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`);
}

export function authRoutes(app: FastifyInstance): void {
  app.get('/api/session', async (req) => ({ enabled: editorEnabled(), authenticated: isAuthenticated(req) }));

  app.post<{ Body: { password?: unknown } }>('/api/login', async (req, reply) => {
    if (!editorEnabled()) return reply.code(403).send({ error: 'disabled' });
    const ip = req.ip;
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return reply.code(429).send({ error: 'locked' });

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!safeEqual(password, config.uiPassword)) {
      const n = (f && f.until <= Date.now() && f.n >= MAX_FAILS ? 0 : f?.n ?? 0) + 1;
      fails.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      if (n >= MAX_FAILS) log.warn(`editor: too many failed logins from ${ip}, locked for 15 minutes`);
      // A short pause makes guessing slow even below the lock threshold.
      await new Promise((r) => setTimeout(r, 800));
      return reply.code(401).send({ error: 'wrong password' });
    }
    fails.delete(ip);
    const expires = Date.now() + SESSION_DAYS * 86_400_000;
    setCookie(req, reply, `${expires}.${sign(expires)}`, SESSION_DAYS * 86_400);
    return { ok: true };
  });

  app.post('/api/logout', async (req, reply) => {
    setCookie(req, reply, '', 0);
    return { ok: true };
  });
}

/** Every /api route except the session ones needs a valid session. */
export function requireSession(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url.split('?')[0]!;
    if (!url.startsWith('/api/') || url === '/api/session' || url === '/api/login' || url === '/api/logout') return;
    if (!isAuthenticated(req)) return reply.code(401).send({ error: 'unauthorized' });
  });
}
