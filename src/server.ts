// HTTP server: addon routes, health check, CORS (required by Stremio web clients), editor (/, /api), AI access (/mcp).
import Fastify, { type FastifyHttpOptions } from 'fastify';
import type { Server } from 'node:http';
import { addonRoutes } from './addon/routes.ts';
import { apiRoutes } from './ui/api.ts';
import { authRoutes, requireSession } from './ui/auth.ts';
import { staticRoutes } from './ui/static.ts';
import { mcpApiRoutes, mcpRoutes } from './mcp/server.ts';
import { oauthRoutes } from './mcp/oauth.ts';
import { VERSION } from './version.ts';
import { config } from './config.ts';

export function buildServer() {
  const trustProxy: FastifyHttpOptions<Server>['trustProxy'] = config.trustProxy;
  const app = Fastify({ logger: false, trustProxy, routerOptions: { ignoreTrailingSlash: true, maxParamLength: 1000 } });

  // The addon is public (Stremio web clients need CORS); the editor's API is same-origin only, and so is the AI
  // access (MCP clients on the web go through their own servers, not the browser).
  app.addHook('onRequest', async (req, reply) => {
    const route = req.routeOptions.url ?? '';
    if (/^\/(api\/|mcp$|oauth\/|\.well-known\/)/.test(route) || /^\/(api\/|mcp(\?|$)|oauth\/|\.well-known\/)/.test(req.url)) return;
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', '*');
  });
  // JSON only: a plain-text body is what a cross-site <form> or no-cors fetch can send.
  app.removeContentTypeParser('text/plain');
  app.options('/*', async (_req, reply) => reply.code(204).send());

  app.get('/health', async () => ({ ok: true, version: VERSION }));

  requireSession(app);
  authRoutes(app);
  apiRoutes(app);
  mcpApiRoutes(app);
  mcpRoutes(app);
  oauthRoutes(app);
  staticRoutes(app);
  addonRoutes(app);
  return app;
}
