// Editor login: one account (username + password, created by the setup wizard on first start), a signed session
// cookie. The password is stored as a scrypt hash in the settings table; nothing about it lives in the code or .env.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { deleteSetting, getSetting, setSetting } from '../db.ts';
import { log } from '../log.ts';
import { revokeAllTokens } from '../mcp/tokens.ts';

const COOKIE = 'myshelf_session';
const SESSION_DAYS = 30;
// Failed logins per client address: after MAX_FAILS the address waits LOCK_MS. Across all addresses, GLOBAL_FAILS
// in a LOCK_MS window stop every login until the window ends (open sessions keep working): many addresses guessing
// together get no further than one. At most MAX_TRACKED addresses are remembered.
const MAX_FAILS = 10;
const LOCK_MS = 15 * 60_000;
const GLOBAL_FAILS = 100;
const MAX_TRACKED = 10_000;
export const MIN_PASSWORD = 8;
const MAX_FIELD = 128;

const fails = new Map<string, { n: number; until: number }>();
const global = { n: 0, since: 0, until: 0 };
const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;

interface Account { username: string; hash: string }

export function getAccount(): Account | undefined {
  const raw = getSetting('account');
  if (!raw) return undefined;
  try {
    const a = JSON.parse(raw) as Account;
    return typeof a.username === 'string' && typeof a.hash === 'string' ? a : undefined;
  } catch {
    return undefined;
  }
}

/** Forget the account: the next visit to the editor opens the setup wizard again (CLI "reset-login"). */
export function resetAccount(): void {
  revokeAllTokens();
  deleteSetting('account');
  deleteSetting('setup_code');
}

// Setup code: whoever reaches a fresh server first could otherwise claim it. The wizard asks for this code, which
// only the log (or the CLI) shows. Kept in the database so that the CLI can print it; dropped once the account exists.
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
let announced = '';

export function setupCode(): string {
  let c = getSetting('setup_code');
  if (!c) {
    const bytes = crypto.randomBytes(12);
    c = Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join('').replace(/(.{4})(?!$)/g, '$1-');
    setSetting('setup_code', c);
  }
  return c;
}

/** Print the setup code in the log, once per code. */
export function announceSetupCode(where: string): void {
  const c = setupCode();
  if (c === announced) return;
  announced = c;
  log.warn(`no editor account yet: open ${where} and enter the setup code ${c}`);
}

const normCode = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return `scrypt:${salt.toString('base64url')}:${(await scrypt(password, salt, 32)).toString('base64url')}`;
}

async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [alg, salt, hash] = stored.split(':');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = await scrypt(password, Buffer.from(salt, 'base64url'), want.length);
  return crypto.timingSafeEqual(got, want);
}

const sameUser = (a: string, b: string) => safeEqual(a.toLowerCase(), b.toLowerCase());

/** Username and password as the editor sends them; undefined when they are not acceptable. */
function credentials(body: unknown): { username: string; password: string } | undefined {
  const b = (body ?? {}) as { username?: unknown; password?: unknown };
  const username = typeof b.username === 'string' ? b.username.trim() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!username || username.length > MAX_FIELD || password.length > MAX_FIELD) return undefined;
  return { username, password };
}

/** HMAC key, created once and kept in the database: sessions survive restarts. */
function secret(): Buffer {
  let s = getSetting('session_secret');
  if (!s) {
    s = crypto.randomBytes(32).toString('base64url');
    setSetting('session_secret', s);
  }
  return Buffer.from(s, 'base64url');
}

// The account takes part in the signature: a new username or password logs every other session out.
const sign = (expires: number, a: Account) =>
  crypto.createHmac('sha256', secret()).update(`${expires}:${a.username}:${a.hash}`).digest('base64url');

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

export function isAuthenticated(req: FastifyRequest): boolean {
  const a = getAccount();
  if (!a) return false;
  const v = readCookie(req, COOKIE);
  const [exp, sig] = v?.split('.') ?? [];
  const expires = Number(exp);
  return Boolean(sig) && Number.isFinite(expires) && expires > Date.now() && safeEqual(sig!, sign(expires, a));
}

function setCookie(req: FastifyRequest, reply: FastifyReply, value: string, maxAge: number): void {
  const secure = req.protocol === 'https' ? '; Secure' : '';
  reply.header('Set-Cookie', `${COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure}`);
}

function startSession(req: FastifyRequest, reply: FastifyReply, a: Account): void {
  const expires = Date.now() + SESSION_DAYS * 86_400_000;
  setCookie(req, reply, `${expires}.${sign(expires, a)}`, SESSION_DAYS * 86_400);
}

/** Counts a failed attempt from this address (and in total), then waits a little. */
async function failed(ip: string): Promise<void> {
  const now = Date.now();
  if (now - global.since > LOCK_MS) Object.assign(global, { n: 0, since: now });
  if (++global.n === GLOBAL_FAILS) {
    global.until = now + LOCK_MS;
    log.warn(`editor: ${GLOBAL_FAILS} failed logins in 15 minutes, logins paused for 15 minutes`);
  }
  if (fails.size >= MAX_TRACKED && !fails.has(ip)) {
    for (const [k, v] of fails) if (v.until <= now) fails.delete(k);
    // Still full: forget the oldest addresses.
    for (const k of fails.keys()) {
      if (fails.size < MAX_TRACKED) break;
      fails.delete(k);
    }
  }
  const f = fails.get(ip);
  const n = (f && f.until <= Date.now() && f.n >= MAX_FAILS ? 0 : f?.n ?? 0) + 1;
  fails.set(ip, { n, until: n >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
  if (n >= MAX_FAILS) log.warn(`editor: too many failed logins from ${ip}, locked for 15 minutes`);
  // A short pause makes guessing slow even below the lock threshold.
  await new Promise((r) => setTimeout(r, 800));
}
const locked = (ip: string) => global.until > Date.now() || (fails.get(ip)?.until ?? 0) > Date.now();

export function authRoutes(app: FastifyInstance): void {
  app.get('/api/session', async (req) => {
    const a = getAccount();
    const authenticated = isAuthenticated(req);
    if (!a) announceSetupCode(`${req.protocol}://${req.host}/`);
    return { setup: !a, authenticated, ...(authenticated ? { username: a!.username } : {}) };
  });

  // First start: whoever opens the editor creates the account. Refused once one exists.
  app.post('/api/setup', async (req, reply) => {
    if (getAccount()) return reply.code(409).send({ error: 'exists' });
    if (locked(req.ip)) return reply.code(429).send({ error: 'locked' });
    const code = (req.body as { code?: unknown } | undefined)?.code;
    if (typeof code !== 'string' || !safeEqual(normCode(code), normCode(setupCode()))) {
      await failed(req.ip);
      return reply.code(403).send({ error: 'code' });
    }
    const c = credentials(req.body);
    if (!c) return reply.code(400).send({ error: 'username' });
    if (c.password.length < MIN_PASSWORD) return reply.code(400).send({ error: 'password' });
    const hash = await hashPassword(c.password);
    // Checked again after the (async) hashing: two wizards racing cannot both win.
    if (getAccount()) return reply.code(409).send({ error: 'exists' });
    const a = { username: c.username, hash };
    setSetting('account', JSON.stringify(a));
    deleteSetting('setup_code');
    log.info(`editor: account "${a.username}" created`);
    startSession(req, reply, a);
    return { ok: true };
  });

  app.post('/api/login', async (req, reply) => {
    const a = getAccount();
    if (!a) return reply.code(409).send({ error: 'setup' });
    if (locked(req.ip)) return reply.code(429).send({ error: 'locked' });
    const c = credentials(req.body);
    // The hash is always computed, so a wrong username takes as long as a wrong password.
    const ok = c ? (await checkPassword(c.password, a.hash)) && sameUser(c.username, a.username) : false;
    if (!ok) {
      await failed(req.ip);
      return reply.code(401).send({ error: 'wrong credentials' });
    }
    fails.delete(req.ip);
    startSession(req, reply, a);
    return { ok: true };
  });

  // New username and/or password, confirmed with the current password. This session stays open, the others end.
  app.put<{ Body: { current?: unknown; username?: unknown; password?: unknown } }>('/api/account', async (req, reply) => {
    const a = getAccount()!;
    if (locked(req.ip)) return reply.code(429).send({ error: 'locked' });
    const current = typeof req.body?.current === 'string' ? req.body.current : '';
    if (!(await checkPassword(current, a.hash))) {
      await failed(req.ip);
      return reply.code(401).send({ error: 'wrong credentials' });
    }
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : a.username;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || username.length > MAX_FIELD) return reply.code(400).send({ error: 'username' });
    if (password && (password.length < MIN_PASSWORD || password.length > MAX_FIELD)) return reply.code(400).send({ error: 'password' });
    const next = { username, hash: password ? await hashPassword(password) : a.hash };
    setSetting('account', JSON.stringify(next));
    // Like the other sessions, AI clients must connect again.
    if (password) revokeAllTokens();
    log.info(`editor: account updated${username !== a.username ? ` (now "${username}")` : ''}`);
    startSession(req, reply, next);
    return { ok: true, username };
  });

  app.post('/api/logout', async (req, reply) => {
    setCookie(req, reply, '', 0);
    return { ok: true };
  });

  // Log out every other device: a new signing key invalidates every cookie, this session gets a fresh one.
  app.post('/api/logout-others', async (req, reply) => {
    setSetting('session_secret', crypto.randomBytes(32).toString('base64url'));
    revokeAllTokens();
    log.info('editor: every other session and AI client logged out');
    startSession(req, reply, getAccount()!);
    return { ok: true };
  });
}

/**
 * A browser request sent by another site (including a sibling subdomain, which SameSite cookies count as the same
 * site). Browsers say where a request comes from in Sec-Fetch-Site, older ones only in Origin; other clients send
 * neither and carry no cookies of ours anyway.
 */
function crossSite(req: FastifyRequest): boolean {
  const site = req.headers['sec-fetch-site'];
  if (typeof site === 'string') return site !== 'same-origin' && site !== 'none';
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    // Through URL both sides lose a default port (Host: example.org:443 vs Origin: https://example.org).
    return new URL(origin).host !== new URL(`${req.protocol}://${req.host}`).host;
  } catch {
    return true;
  }
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

const OPEN = new Set(['/api/session', '/api/setup', '/api/login', '/api/logout']);

/** Every /api route except the session ones needs a valid session; changes must come from the editor's own pages. */
export function requireSession(app: FastifyInstance): void {
  app.addHook('onRequest', async (req, reply) => {
    // The matched route decides, not req.url alone: the router decodes the path (/%61pi/keys reaches /api/keys).
    const route = req.routeOptions.url;
    const url = req.url.split('?')[0]!.replace(/\/+$/, '');
    if (!(route?.startsWith('/api/') || url.startsWith('/api/'))) return;
    if (!SAFE.has(req.method) && crossSite(req)) return reply.code(403).send({ error: 'cross-site' });
    if (OPEN.has(route ?? url)) return;
    if (!isAuthenticated(req)) return reply.code(401).send({ error: 'unauthorized' });
  });
}
