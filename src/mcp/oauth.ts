// OAuth 2.1 for the AI access, as MCP clients on the web need it (Claude's custom connectors): metadata
// (.well-known), dynamic client registration, client ID metadata documents (CIMD), authorization with PKCE (S256)
// through a consent page of the editor (/authorize), and the token endpoint (codes, rotating refresh tokens).
// Everything answers 404 while the AI access is off.
import crypto from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import net from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { getDb } from '../db.ts';
import { log } from '../log.ts';
import { publicBase } from '../addon/routes.ts';
import { ACCESS_TTL, CODE_TTL, REFRESH_TTL, consumeToken, findToken, issueToken, newGrantId, revokeGrant, spendToken } from './tokens.ts';
import { mcpEnabled, mcpUrl } from './server.ts';

const SCOPES = ['myshelf', 'offline_access'];
const MAX_CLIENTS = 50;
const MAX_REDIRECTS = 5;
/** A pending authorization waits this long for the user's decision. */
const PENDING_MS = 10 * 60_000;
const MAX_PENDING = 100;
/** A CIMD document is fetched again after this. */
const CIMD_TTL = 86_400_000;
const CIMD_MAX = 10 * 1024;
const CIMD_TIMEOUT = 5000;
/** A refresh token replayed within this (a client retrying) fails without revoking the consent. */
const REPLAY_GRACE = 60_000;

export interface Client { id: string; name: string; redirectUris: string[]; cimd: boolean; createdAt: number }

interface ClientRow { id: string; name: string; redirect_uris: string; created_at: number; cimd: number }

const fromRow = (r: ClientRow): Client => ({ id: r.id, name: r.name, redirectUris: JSON.parse(r.redirect_uris) as string[], cimd: r.cimd === 1, createdAt: r.created_at });

function getClient(id: string): Client | undefined {
  const r = getDb().prepare('SELECT * FROM mcp_clients WHERE id = ?').get(id) as ClientRow | undefined;
  return r && fromRow(r);
}

function saveClient(c: Client): void {
  getDb().prepare('INSERT OR REPLACE INTO mcp_clients (id, name, redirect_uris, created_at, cimd) VALUES (?, ?, ?, ?, ?)')
    .run(c.id, c.name, JSON.stringify(c.redirectUris), c.createdAt, c.cimd ? 1 : 0);
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** A redirect a client may register: https, or http on this computer (CLI clients). */
function redirectAllowed(uri: unknown): uri is string {
  if (typeof uri !== 'string' || uri.length > 500) return false;
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname));
  } catch {
    return false;
  }
}

/** The redirect given at authorization matches a registered one: exactly, except the port on loopback. */
function redirectMatches(client: Client, uri: string): boolean {
  if (client.redirectUris.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) return false;
  return client.redirectUris.some((r) => {
    const x = new URL(r);
    return x.protocol === 'http:' && x.hostname === u.hostname && x.pathname === u.pathname && x.search === u.search;
  });
}

const cleanName = (v: unknown, fallback: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : fallback);

/** Dynamic registration: makes room by dropping the oldest clients that hold no tokens. */
export function registerClient(name: string, redirectUris: string[], now = Date.now()): Client | undefined {
  const db = getDb();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM mcp_clients').get() as { n: number }).n;
  if (count >= MAX_CLIENTS) {
    db.prepare(`DELETE FROM mcp_clients WHERE id IN (SELECT id FROM mcp_clients c WHERE NOT EXISTS
      (SELECT 1 FROM mcp_tokens t WHERE t.client_id = c.id) ORDER BY created_at LIMIT ?)`).run(count - MAX_CLIENTS + 1);
    if ((db.prepare('SELECT COUNT(*) AS n FROM mcp_clients').get() as { n: number }).n >= MAX_CLIENTS) return undefined;
  }
  const c: Client = { id: `mcl_${crypto.randomBytes(16).toString('base64url')}`, name, redirectUris, cimd: false, createdAt: now };
  saveClient(c);
  return c;
}

// --- Client ID metadata documents: the client_id is an https URL serving the client's description. ---

const blocked = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(a, p, 'ipv4');
for (const [a, p] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['64:ff9b::', 96]] as const) blocked.addSubnet(a, p, 'ipv6');

/** An address on the public internet (not this machine, the LAN, link-local, multicast…). */
export function isPublicAddress(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return isPublicAddress(mapped);
  const family = net.isIP(ip);
  if (!family) return false;
  return !blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** DNS lookup that refuses names resolving to non-public addresses (checked on the connection itself). */
const publicLookup: net.LookupFunction = (host, opts, cb) => {
  dns.lookup(host, { all: true }, (err, addrs) => {
    if (err) return (cb as (e: Error) => void)(err);
    if (!addrs.length || addrs.some((a) => !isPublicAddress(a.address))) return (cb as (e: Error) => void)(new Error(`${host}: not a public address`));
    if ((opts as { all?: boolean }).all) return (cb as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, addrs);
    cb(null, addrs[0]!.address, addrs[0]!.family);
  });
};

/** GET a small JSON document from a public https host: no redirects, size and time limits. Replaceable in tests. */
export const cimdFetch = {
  get(url: string): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const req = https.get(url, { lookup: publicLookup, timeout: CIMD_TIMEOUT, headers: { accept: 'application/json' } }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > CIMD_MAX) {
            req.destroy(new Error('document too large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            reject(new Error('not JSON'));
          }
        });
        res.on('error', reject);
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
    });
  },
};

const isCimdId = (id: string) => /^https:\/\/[^/]+\/./.test(id);

/** The client of an authorization: registered, or described by its CIMD document (fetched, then kept a day). */
export async function resolveClient(id: string, now = Date.now()): Promise<Client | undefined> {
  const known = getClient(id);
  if (known && (!known.cimd || now - known.createdAt < CIMD_TTL)) return known;
  if (!isCimdId(id)) return undefined;
  try {
    const u = new URL(id);
    if (u.hash || u.username || u.password) return undefined;
    const doc = (await cimdFetch.get(id)) as { client_id?: unknown; client_name?: unknown; redirect_uris?: unknown } | null;
    if (!doc || typeof doc !== 'object' || doc.client_id !== id) throw new Error('client_id differs from the URL');
    const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : [];
    if (!uris.length || uris.length > MAX_REDIRECTS || !uris.every(redirectAllowed)) throw new Error('redirect_uris');
    const c: Client = { id, name: cleanName(doc.client_name, u.hostname), redirectUris: uris, cimd: true, createdAt: now };
    saveClient(c);
    return c;
  } catch (e) {
    log.warn(`mcp: client metadata ${id}: ${(e as Error).message}`);
    return known;
  }
}

// --- Authorizations waiting for the user's decision on /authorize. ---

interface Pending {
  clientId: string;
  clientName: string;
  redirectUri: string;
  state?: string;
  challenge: string;
  scope: string;
  at: number;
}

const pending = new Map<string, Pending>();

function addPending(p: Pending): string {
  for (const [k, v] of pending) if (p.at - v.at >= PENDING_MS || pending.size >= MAX_PENDING) pending.delete(k);
  const id = crypto.randomBytes(16).toString('base64url');
  pending.set(id, p);
  return id;
}

function getPending(id: unknown): Pending | undefined {
  const p = typeof id === 'string' ? pending.get(id) : undefined;
  if (p && Date.now() - p.at >= PENDING_MS) {
    pending.delete(id as string);
    return undefined;
  }
  return p;
}

function withParams(uri: string, params: Record<string, string | undefined>): string {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/** Scopes granted: ours, offline_access only when asked. */
function grantedScope(asked: unknown): string {
  const want = typeof asked === 'string' ? asked.split(/\s+/) : [];
  return want.includes('offline_access') ? SCOPES.join(' ') : 'myshelf';
}

const errorPage = (reply: FastifyReply, text: string) =>
  reply.code(400).type('text/plain; charset=utf-8').header('Cache-Control', 'no-store').send(`MyShelf: ${text}\n`);

const s256 = (verifier: string) => crypto.createHash('sha256').update(verifier).digest('base64url');

function tokenError(reply: FastifyReply, error: string, description?: string) {
  return reply.code(error === 'invalid_client' ? 401 : 400).header('Cache-Control', 'no-store').send({ error, ...(description ? { error_description: description } : {}) });
}

const base = (req: FastifyRequest) => publicBase(req).replace(/\/+$/, '');

export function oauthRoutes(app: FastifyInstance): void {
  // Off: nothing of this exists.
  app.addHook('onRequest', async (req, reply) => {
    const route = req.routeOptions.url ?? '';
    if (/^\/(\.well-known\/oauth-|oauth\/|api\/oauth\/)/.test(route) && !mcpEnabled()) return reply.code(404).send({ error: 'disabled' });
  });

  const resource = (req: FastifyRequest) => ({
    resource: mcpUrl(base(req)),
    authorization_servers: [base(req)],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'MyShelf',
  });
  app.get('/.well-known/oauth-protected-resource', async (req) => resource(req));
  app.get('/.well-known/oauth-protected-resource/mcp', async (req) => resource(req));

  app.get('/.well-known/oauth-authorization-server', async (req) => {
    const b = base(req);
    return {
      issuer: b,
      authorization_endpoint: `${b}/oauth/authorize`,
      token_endpoint: `${b}/oauth/token`,
      registration_endpoint: `${b}/oauth/register`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: SCOPES,
    };
  });

  // Dynamic client registration (public clients only).
  app.post<{ Body: Record<string, unknown> }>('/oauth/register', { bodyLimit: 16 * 1024 }, async (req, reply) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris : [];
    if (!uris.length || uris.length > MAX_REDIRECTS || !uris.every(redirectAllowed)) {
      return reply.code(400).send({ error: 'invalid_redirect_uri', error_description: 'https, or http on localhost' });
    }
    if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== 'none') {
      return reply.code(400).send({ error: 'invalid_client_metadata', error_description: 'token_endpoint_auth_method: none' });
    }
    const types = Array.isArray(b.grant_types) ? b.grant_types : [];
    if (types.some((t) => t !== 'authorization_code' && t !== 'refresh_token')) {
      return reply.code(400).send({ error: 'invalid_client_metadata', error_description: 'grant_types: authorization_code, refresh_token' });
    }
    const c = registerClient(cleanName(b.client_name, 'AI client'), uris);
    if (!c) return reply.code(503).send({ error: 'temporarily_unavailable', error_description: 'too many clients' });
    log.info(`mcp: client "${c.name}" registered`);
    return reply.code(201).header('Cache-Control', 'no-store').send({
      client_id: c.id,
      client_id_issued_at: Math.floor(c.createdAt / 1000),
      client_name: c.name,
      redirect_uris: c.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });

  // Start of an authorization: checked here, decided by the user on /authorize. Errors about the client or its
  // redirect are shown, never sent back (no open redirect); the others go back to the client.
  app.get<{ Querystring: Record<string, string | undefined> }>('/oauth/authorize', async (req, reply) => {
    const q = req.query;
    const client = q.client_id ? await resolveClient(q.client_id) : undefined;
    if (!client) return errorPage(reply, 'unknown client');
    const redirectUri = q.redirect_uri ?? (client.redirectUris.length === 1 ? client.redirectUris[0]! : undefined);
    if (!redirectUri || !redirectMatches(client, redirectUri)) return errorPage(reply, 'redirect_uri not registered for this client');
    const back = (error: string, description: string) =>
      reply.redirect(withParams(redirectUri, { error, error_description: description, state: q.state, iss: base(req) }), 302);
    if (q.response_type !== 'code') return back('unsupported_response_type', 'response_type=code');
    if (!q.code_challenge || q.code_challenge_method !== 'S256' || !/^[\w-]{43,128}$/.test(q.code_challenge)) return back('invalid_request', 'PKCE with S256 required');
    if (q.resource !== undefined && q.resource.replace(/\/+$/, '') !== mcpUrl(base(req))) return back('invalid_target', 'unknown resource');
    const id = addPending({ clientId: client.id, clientName: client.name, redirectUri, state: q.state, challenge: q.code_challenge, scope: grantedScope(q.scope), at: Date.now() });
    return reply.redirect(`/authorize?req=${encodeURIComponent(id)}`, 302);
  });

  // The consent page (editor, session required by /api).
  app.get<{ Params: { id: string } }>('/api/oauth/requests/:id', async (req, reply) => {
    const p = getPending(req.params.id);
    if (!p) return reply.code(404).send({ error: 'expired' });
    return { client: p.clientName, redirectHost: new URL(p.redirectUri).host };
  });

  app.post<{ Body: { req?: unknown; allow?: unknown } }>('/api/oauth/decision', async (req, reply) => {
    const p = getPending(req.body?.req);
    if (!p) return reply.code(404).send({ error: 'expired' });
    pending.delete(req.body!.req as string);
    const iss = base(req);
    if (req.body?.allow !== true) {
      log.info(`mcp: access refused to "${p.clientName}"`);
      return { redirect: withParams(p.redirectUri, { error: 'access_denied', state: p.state, iss }) };
    }
    const code = issueToken('code', newGrantId(), {
      clientId: p.clientId,
      name: p.clientName,
      data: { redirectUri: p.redirectUri, challenge: p.challenge, scope: p.scope },
      ttl: CODE_TTL,
    });
    log.info(`mcp: access granted to "${p.clientName}"`);
    return { redirect: withParams(p.redirectUri, { code, state: p.state, iss }) };
  });

  // Token endpoint: form-urlencoded, as OAuth wants (the parser exists only here).
  app.register(async (sub) => {
    sub.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, body, done) => {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    });
    sub.post<{ Body: Record<string, string | undefined> }>('/oauth/token', async (req, reply) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      if (!b.client_id) return tokenError(reply, 'invalid_client', 'client_id required');

      const issue = (grantId: string, clientId: string, name: string, scope: string, since: number) => {
        const access = issueToken('access', grantId, { clientId, name, ttl: ACCESS_TTL });
        const refresh = issueToken('refresh', grantId, { clientId, name, data: { since, scope }, ttl: REFRESH_TTL });
        return reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache').send({
          access_token: access,
          token_type: 'Bearer',
          expires_in: ACCESS_TTL / 1000,
          refresh_token: refresh,
          scope,
        });
      };

      if (b.grant_type === 'authorization_code') {
        if (!b.code || !b.code_verifier) return tokenError(reply, 'invalid_request', 'code and code_verifier required');
        const code = findToken(b.code, ['code']);
        // One use only, whatever happens next.
        if (!code || !consumeToken(b.code)) return tokenError(reply, 'invalid_grant', 'code not valid');
        const d = code.data as { redirectUri: string; challenge: string; scope: string };
        if (code.clientId !== b.client_id) return tokenError(reply, 'invalid_grant', 'code issued to another client');
        if (b.redirect_uri !== undefined && b.redirect_uri !== d.redirectUri) return tokenError(reply, 'invalid_grant', 'redirect_uri differs');
        if (s256(b.code_verifier) !== d.challenge) return tokenError(reply, 'invalid_grant', 'code_verifier does not match');
        return issue(code.grantId, code.clientId, code.name ?? 'AI client', d.scope, Date.now());
      }

      if (b.grant_type === 'refresh_token') {
        if (!b.refresh_token) return tokenError(reply, 'invalid_request', 'refresh_token required');
        const t = findToken(b.refresh_token, ['refresh', 'spent']);
        if (!t) return tokenError(reply, 'invalid_grant', 'refresh_token not valid');
        if (t.kind === 'spent') {
          // Used already: stolen, or a client retrying. Past a short grace, the whole consent goes.
          const spentAt = (t.data as { spentAt?: number } | undefined)?.spentAt ?? 0;
          if (Date.now() - spentAt > REPLAY_GRACE) {
            revokeGrant(t.grantId);
            log.warn(`mcp: a used refresh token of "${t.name ?? '?'}" came back, access revoked`);
          }
          return tokenError(reply, 'invalid_grant', 'refresh_token already used');
        }
        if (t.clientId !== b.client_id) return tokenError(reply, 'invalid_grant', 'refresh_token issued to another client');
        if (!spendToken(b.refresh_token)) return tokenError(reply, 'invalid_grant', 'refresh_token not valid');
        const d = (t.data ?? {}) as { since?: number; scope?: string };
        return issue(t.grantId, t.clientId, t.name ?? 'AI client', d.scope ?? 'myshelf', d.since ?? t.createdAt);
      }

      return tokenError(reply, 'unsupported_grant_type');
    });
  });
}
