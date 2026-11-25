// HTTP server: addon routes, health check, CORS (required by Stremio web clients).
import Fastify from 'fastify';
import { addonRoutes } from './addon/routes.ts';
import { VERSION } from './version.ts';

export function buildServer() {
  const app = Fastify({ logger: false, trustProxy: true, routerOptions: { ignoreTrailingSlash: true, maxParamLength: 1000 } });

  app.addHook('onRequest', async (_req, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', '*');
  });
  app.options('/*', async (_req, reply) => reply.code(204).send());

  app.get('/health', async () => ({ ok: true, version: VERSION }));
  app.get('/', async (_req, reply) =>
    reply.type('text/plain; charset=utf-8').send(`MyShelf ${VERSION}\nInstall URL: /<token>/manifest.json\n`),
  );

  addonRoutes(app);
  return app;
}
