// AI access (MCP): POST /mcp (Streamable HTTP, no sessions: every request carries its bearer token and gets a fresh
// MCP server), and the editor's settings for it (/api/mcp…). Off by default: while off, /mcp answers 404.
import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';
import { config } from '../config.ts';
import { deleteSetting, getSetting, setSetting } from '../db.ts';
import { log } from '../log.ts';
import { publicBase } from '../addon/routes.ts';
import { VERSION } from '../version.ts';
import { INSTRUCTIONS } from './instructions.ts';
import { listGrants, listPersonalTokens, newPersonalToken, revokeGrant, verifyBearer } from './tokens.ts';
import { registerTools } from './tools.ts';

const ENABLED = 'mcp.enabled';
const BODY_LIMIT = 1024 * 1024;
/** Wrong tokens allowed per address in LOCK_MS. */
const MAX_FAILS = 20;
const LOCK_MS = 15 * 60_000;
const MAX_TRACKED = 1000;

export const mcpEnabled = () => getSetting(ENABLED) === '1';

/** The address clients connect to: BASE_URL/mcp (OAuth needs the exact public URL). */
export const mcpUrl = (base = config.baseUrl) => `${base}/mcp`;
const baseOk = () => /^https:\/\//.test(config.baseUrl);

const fails = new Map<string, { n: number; since: number }>();
function locked(ip: string): boolean {
  const f = fails.get(ip);
  return Boolean(f && f.n >= MAX_FAILS && Date.now() - f.since < LOCK_MS);
}
function failed(ip: string): void {
  const now = Date.now();
  if (fails.size >= MAX_TRACKED && !fails.has(ip)) {
    for (const [k, v] of fails) if (now - v.since >= LOCK_MS) fails.delete(k);
    for (const k of fails.keys()) {
      if (fails.size < MAX_TRACKED) break;
      fails.delete(k);
    }
  }
  const f = fails.get(ip);
  const fresh = !f || now - f.since >= LOCK_MS;
  fails.set(ip, { n: fresh ? 1 : f.n + 1, since: fresh ? now : f.since });
  if (!fresh && f.n + 1 === MAX_FAILS) log.warn(`mcp: too many wrong tokens from ${ip}, locked for 15 minutes`);
}

const isLocal = (req: FastifyRequest) => req.ip === '127.0.0.1' || req.ip === '::1' || req.ip === '::ffff:127.0.0.1';

function buildServer(client: string, base?: string): McpServer {
  const server = new McpServer({ name: 'myshelf', title: 'MyShelf', version: VERSION }, { instructions: INSTRUCTIONS });
  registerTools(server, client, base || undefined);
  return server;
}

// The client's name (a personal token's, or the OAuth client's) travels in authInfo: the editor shows it. So does the
// public address of the server (sending to Nuvio needs it).
const handler = createMcpHandler((ctx) => buildServer(String(ctx.authInfo?.extra?.client ?? 'AI'), ctx.authInfo?.extra?.base as string | undefined), {
  onerror: (e) => log.debug(`mcp: ${e.message}`),
  maxRequestBodySize: BODY_LIMIT,
});

/** The Fastify request as a web Request for the SDK (the JSON body is passed already parsed). */
function webRequest(req: FastifyRequest): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined || k === 'content-length' || k === 'host' || k === 'connection' || k === 'transfer-encoding') continue;
    for (const x of Array.isArray(v) ? v : [v]) headers.append(k, x);
  }
  return new Request(`${publicBase(req)}${req.url}`, { method: req.method, headers });
}

async function sendWeb(reply: FastifyReply, res: Response): Promise<FastifyReply> {
  reply.code(res.status);
  res.headers.forEach((v, k) => {
    if (k !== 'content-length') reply.header(k, v);
  });
  if (!res.body) return reply.send();
  if ((res.headers.get('content-type') ?? '').includes('text/event-stream')) {
    return reply.send(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream));
  }
  return reply.send(Buffer.from(await res.arrayBuffer()));
}

export function mcpRoutes(app: FastifyInstance): void {
  app.route({
    method: ['POST', 'GET', 'DELETE'],
    url: '/mcp',
    bodyLimit: BODY_LIMIT,
    handler: async (req, reply) => {
      if (!mcpEnabled()) return reply.code(404).send({ error: 'disabled' });
      if (locked(req.ip)) return reply.code(429).send({ error: 'locked' });
      const base = publicBase(req);
      const auth = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
      const token = auth ? verifyBearer(auth) : undefined;
      if (!token) {
        if (auth) failed(req.ip);
        // Claude reads WWW-Authenticate only on a 401.
        reply.header('WWW-Authenticate', `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="myshelf offline_access"`);
        return reply.code(401).send({ error: 'unauthorized' });
      }
      if (!baseOk() && !isLocal(req)) return reply.code(503).send({ error: 'BASE_URL' });
      // Stateless: no session to open (GET) or close (DELETE).
      if (req.method !== 'POST') return reply.code(405).header('Allow', 'POST').send({ error: 'method not allowed' });
      const res = await handler.fetch(webRequest(req), {
        parsedBody: req.body,
        authInfo: { token: auth!, clientId: token.clientId ?? `personal:${token.grantId}`, scopes: ['myshelf'], extra: { client: token.name || 'AI', base } },
      });
      return sendWeb(reply, res);
    },
  });
}

/** Settings → AI: on/off, the address to give clients, personal tokens. */
export function mcpApiRoutes(app: FastifyInstance): void {
  app.get('/api/mcp', async () => ({
    enabled: mcpEnabled(),
    url: config.baseUrl ? mcpUrl() : null,
    baseOk: baseOk(),
    tokens: listPersonalTokens(),
    clients: listGrants(),
  }));

  app.put<{ Body: { enabled?: unknown } }>('/api/mcp/settings', async (req, reply) => {
    if (typeof req.body?.enabled !== 'boolean') return reply.code(400).send({ error: 'enabled' });
    if (req.body.enabled) setSetting(ENABLED, '1');
    else deleteSetting(ENABLED);
    log.info(`AI access (MCP) ${req.body.enabled ? 'on' : 'off'}`);
    return { enabled: mcpEnabled() };
  });

  // A personal token, shown once (Claude Code and other clients that send a header).
  app.post<{ Body: { name?: unknown } }>('/api/mcp/tokens', async (req, reply) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name || name.length > 60) return reply.code(400).send({ error: 'name' });
    if (listPersonalTokens().length >= 20) return reply.code(409).send({ error: 'too many' });
    const { id, token } = newPersonalToken(name);
    log.info(`mcp: personal token "${name}" created`);
    return { id, token, tokens: listPersonalTokens() };
  });

  app.delete<{ Params: { id: string } }>('/api/mcp/grants/:id', async (req, reply) => {
    if (!revokeGrant(req.params.id)) return reply.code(404).send({ error: 'not found' });
    log.info('mcp: access revoked');
    return { tokens: listPersonalTokens(), clients: listGrants() };
  });
}
