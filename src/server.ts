// HTTP server: addon routes, health check, CORS (required by Stremio web clients), editor (/ui, /api).
import Fastify from 'fastify';
import { addonRoutes } from './addon/routes.ts';
import { apiRoutes } from './ui/api.ts';
import { authRoutes, requireSession } from './ui/auth.ts';
import { staticRoutes } from './ui/static.ts';
import { VERSION } from './version.ts';

export function buildServer() {
  const app = Fastify({ logger: false, trustProxy: true, routerOptions: { ignoreTrailingSlash: true, maxParamLength: 1000 } });

  // The addon is public (Stremio web clients need CORS); the editor and its API are same-origin only.
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api/') || req.url.startsWith('/ui')) return;
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', '*');
  });
  app.options('/*', async (_req, reply) => reply.code(204).send());

  app.get('/health', async () => ({ ok: true, version: VERSION }));
  app.get('/', async (_req, reply) =>
    reply.type('text/plain; charset=utf-8').send(`MyShelf ${VERSION}\nInstall URL: /<token>/manifest.json\nEditor: /ui\n`),
  );

  requireSession(app);
  authRoutes(app);
  apiRoutes(app);
  staticRoutes(app);
  addonRoutes(app);
  return app;
}
