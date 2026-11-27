// HTTP server: addon routes, health check, CORS (required by Stremio web clients), editor (/, /api).
import Fastify, { type FastifyHttpOptions } from 'fastify';
import type { Server } from 'node:http';
import { addonRoutes } from './addon/routes.ts';
import { apiRoutes } from './ui/api.ts';
import { authRoutes, requireSession } from './ui/auth.ts';
import { staticRoutes } from './ui/static.ts';
import { VERSION } from './version.ts';
import { config } from './config.ts';

export function buildServer() {
  const trustProxy: FastifyHttpOptions<Server>['trustProxy'] = config.trustProxy;
  const app = Fastify({ logger: false, trustProxy, routerOptions: { ignoreTrailingSlash: true, maxParamLength: 1000 } });

  // The addon is public (Stremio web clients need CORS); the editor's API is same-origin only.
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') || req.routeOptions.url?.startsWith('/api/')) return;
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
  staticRoutes(app);
  addonRoutes(app);
  return app;
}
