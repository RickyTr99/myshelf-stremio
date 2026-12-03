// Stremio addon protocol routes: /<token>/manifest.json, /<token>/catalog/<type>/<id>[/<extra>].json,
// /<token>/meta/<type>/<id>.json, plus /<token>/collections.json for Nuvio.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { config } from '../config.ts';
import { coversDir } from './billboard.ts';
import { loadProfile } from '../profile/store.ts';
import { buildCollections, buildManifest, personalNames } from './manifest.ts';
import { getCatalog, type CatalogExtra } from './catalog.ts';
import { applyCovers, folderCoversQuick } from './covers.ts';
import { getMeta } from '../meta/index.ts';
import { log } from '../log.ts';
import { collectionsHash, recordClient, recordCollectionsServed } from '../status.ts';
import { getViewer, touchViewer } from '../foryou/viewers.ts';
import type { LoadedProfile } from '../profile/store.ts';

function parseExtra(s: string | undefined): CatalogExtra {
  if (!s) return {};
  const out: Record<string, string> = {};
  for (const part of s.split('&')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    try {
      out[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1).replace(/\+/g, ' '));
    } catch {
      /* malformed escape: ignore this pair */
    }
  }
  return out;
}

/** "<id>.json" or "<id>/<extra>.json" → parts. IDs may contain dots. */
export function parseCatalogPath(rest: string): { id: string; extra: CatalogExtra } | undefined {
  if (!rest.endsWith('.json')) return undefined;
  const body = rest.slice(0, -5);
  const slash = body.indexOf('/');
  const id = slash < 0 ? body : body.slice(0, slash);
  if (!id) return undefined;
  return { id, extra: parseExtra(slash < 0 ? undefined : body.slice(slash + 1)) };
}

const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'not found' });

/** Public URL of this server: BASE_URL, or the address the client used. */
export const publicBase = (req: FastifyRequest) => config.baseUrl || `${req.protocol}://${req.host}`;

/** The viewer named in the URL, if it exists (an unknown one serves the shared rows, never an error). */
function viewerOf(id: string | undefined): string | undefined {
  if (!id) return undefined;
  const v = getViewer(id);
  if (v) touchViewer(v.id);
  return v?.id;
}

type AddonParams = { token: string; viewer?: string };

export function addonRoutes(app: FastifyInstance): void {
  // Every addon route also exists under /<token>/v/<viewer>/…: the URL installed on one Nuvio profile.
  const both = (path: string) => [`/:token${path}`, `/:token/v/:viewer${path}`];

  const manifest = async (req: FastifyRequest<{ Params: AddonParams }>, reply: FastifyReply) => {
    const p = loadProfile(req.params.token);
    if (!p) return notFound(reply);
    recordClient(p.slug, 'manifest', req.headers['user-agent']);
    reply.header('Cache-Control', 'max-age=300');
    const viewer = viewerOf(req.params.viewer);
    return buildManifest(p, viewer ? await personalNames(p, viewer) : undefined);
  };
  for (const url of both('/manifest.json')) app.get(url, manifest);

  // ?download: sent as a file to save (phones show JSON as text otherwise).
  app.get<{ Params: { token: string }; Querystring: { download?: string } }>('/:token/collections.json', async (req, reply) => {
    const p = loadProfile(req.params.token);
    if (!p) return notFound(reply);
    reply.header('Cache-Control', 'no-store');
    if (req.query.download !== undefined) reply.header('Content-Disposition', `attachment; filename="myshelf-collections-${p.slug}.json"`);
    const collections = buildCollections(p);
    recordCollectionsServed(p.slug, collectionsHash(collections));
    return applyCovers(collections, await folderCoversQuick(p), publicBase(req));
  });

  // Collection covers drawn by MyShelf (content-addressed: a file never changes).
  app.get<{ Params: { file: string } }>('/covers/:file', async (req, reply) => {
    if (!/^[a-f0-9]{20}\.jpg$/.test(req.params.file)) return notFound(reply);
    const file = path.join(coversDir(), req.params.file);
    if (!fs.existsSync(file)) return notFound(reply);
    reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    return reply.type('image/jpeg').send(fs.createReadStream(file));
  });

  const catalog = async (req: FastifyRequest<{ Params: AddonParams & { type: string; '*': string } }>, reply: FastifyReply) => {
    const p = loadProfile(req.params.token);
    const parsed = parseCatalogPath(req.params['*']);
    if (!p || !parsed) return notFound(reply);
    recordClient(p.slug, 'catalog', req.headers['user-agent']);
    const viewer = viewerOf(req.params.viewer);
    const metas = await getCatalog(p, req.params.type, parsed.id, parsed.extra, viewer);
    if (!metas) return notFound(reply);
    // Short max-age: edits in the editor reach clients within minutes (rows are cached server-side anyway).
    const searching = !!parsed.extra.search;
    // An empty row (e.g. "For you" not computed yet) is not kept by the client: it asks again next time.
    reply.header('Cache-Control', !metas.length ? 'no-store' : searching ? 'max-age=600' : 'max-age=300, stale-while-revalidate=14400, stale-if-error=604800');
    return { metas };
  };
  for (const url of both('/catalog/:type/*')) app.get(url, catalog);

  // Details page. Not found (or the source failing with nothing cached): 404, and the client asks its next addon.
  const meta = async (req: FastifyRequest<{ Params: AddonParams & { type: string; '*': string } }>, reply: FastifyReply) => {
    const p: LoadedProfile | undefined = loadProfile(req.params.token);
    const rest = req.params['*'];
    if (!p || p.profile.meta === false || !rest.endsWith('.json')) return notFound(reply);
    recordClient(p.slug, 'meta', req.headers['user-agent']);
    let id: string;
    try {
      id = decodeURIComponent(rest.slice(0, -5));
    } catch {
      return notFound(reply);
    }
    const meta = await getMeta(req.params.type, id, { language: p.profile.language, region: p.profile.region, episodes: p.profile.episodes }).catch((e) => {
      log.warn(`meta ${req.params.type}/${id} failed`, e);
      return undefined;
    });
    if (!meta) return notFound(reply);
    reply.header('Cache-Control', 'max-age=21600, stale-while-revalidate=86400, stale-if-error=604800');
    return { meta };
  };
  for (const url of both('/meta/:type/*')) app.get(url, meta);
}
