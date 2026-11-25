// Editor API: profiles (read, save), catalog previews, server status. Mounted under /api, session required.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.ts';
import { KEY_NAMES, checkKey, getKey, keyHint, keySource, keys, setKey, type KeyName } from '../secrets.ts';
import { cacheDelete } from '../cache.ts';
import { getCatalog, previewCatalog } from '../addon/catalog.ts';
import { folderCoversQuick } from '../addon/covers.ts';
import { listBuiltins, resolveBuiltin } from '../catalogs/registry.ts';
import { SERVICES } from '../catalogs/services.ts';
import { publicBase } from '../addon/routes.ts';
import { log } from '../log.ts';
import { catalogKey, resolveProfile } from '../profile/resolve.ts';
import { forgetLoaded, getProfileBySlug, installUrl, listProfiles, loadProfile, parseProfile, saveProfile, slugify } from '../profile/store.ts';
import { ProfileError, validateProfile } from '../profile/validate.ts';
import type { Profile } from '../types.ts';
import { VERSION } from '../version.ts';

const PREVIEW_MAX = 20;

/** The editor shows posters ~70px wide: ask TMDB for its smallest useful size. */
const smallPoster = (url?: string) => url?.replace(/(image\.tmdb\.org\/t\/p\/)w\d+\//, '$1w185/');

/** TMDB backdrops (w780/w1280) in the size the editor tiles need. */
const smallBackdrop = (url: string) => url.replace(/(image\.tmdb\.org\/t\/p\/)w\d+\//, '$1w300/');

/** The file a profile was loaded from (<data>/profiles/<name>.json), if any. */
function profileFile(slug: string): string | undefined {
  const dir = path.join(config.dataDir, 'profiles');
  if (!fs.existsSync(dir)) return undefined;
  const f = fs.readdirSync(dir).find((f) => f.endsWith('.json') && slugify(path.basename(f, '.json')) === slug);
  return f && path.join(dir, f);
}

/**
 * Profile files are loaded at every start and would overwrite what the editor saved: the editor writes the file
 * too. A token kept in the file stays there.
 */
function writeProfileFile(slug: string, profile: Profile): void {
  const file = profileFile(slug);
  if (!file) return;
  let token: unknown;
  try {
    token = (JSON.parse(fs.readFileSync(file, 'utf8')) as { token?: unknown }).token;
  } catch {
    /* unreadable file: rewrite it */
  }
  const out = typeof token === 'string' ? { token, ...profile } : profile;
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n');
  fs.renameSync(tmp, file);
}

/** Declared catalogs as the editor shows them: resolved name and source, or why they are off. */
function editorRows(slug: string) {
  const sp = getProfileBySlug(slug);
  if (!sp) return undefined;
  const lp = loadProfile(sp.token)!;
  return sp.profile.catalogs.map((def) => {
    const r = lp.byKey.get(catalogKey(def.type, def.id));
    const off = lp.unavailable.find((u) => u.id === def.id && u.type === def.type);
    return {
      id: def.id,
      type: def.type,
      name: r?.name || def.name || def.id,
      // An unavailable predefined catalog still has a known source (e.g. Trakt without its key).
      kind: r?.source.kind ?? (def.source.kind === 'builtin' ? resolveBuiltin(def.id, sp.profile.language)?.source.kind : undefined) ?? def.source.kind,
      available: Boolean(r),
      ...(off ? { reason: off.reason } : {}),
    };
  });
}

export function apiRoutes(app: FastifyInstance): void {
  app.get('/api/status', async () => ({
    version: VERSION,
    keys: { tmdb: keys.tmdb(), trakt: keys.trakt(), mdblist: keys.mdblist() },
  }));

  app.get('/api/profiles', async (req) =>
    listProfiles().map((p) => ({
      slug: p.slug,
      name: p.profile.name,
      catalogs: p.profile.catalogs.length,
      collections: p.profile.collections?.length ?? 0,
      installUrl: installUrl(p.token, publicBase(req)),
      updatedAt: p.updatedAt,
    })),
  );

  app.get<{ Params: { slug: string } }>('/api/profiles/:slug', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    const base = publicBase(req);
    return {
      slug: sp.slug,
      updatedAt: sp.updatedAt,
      installUrl: installUrl(sp.token, base),
      collectionsUrl: `${base}/${sp.token}/collections.json`,
      profile: sp.profile,
      rows: editorRows(sp.slug),
    };
  });

  // Save the whole profile. `updatedAt` must match the stored one: two tabs (or the file) can't overwrite each other.
  app.put<{ Params: { slug: string }; Body: { profile?: unknown; updatedAt?: unknown } }>('/api/profiles/:slug', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    if (req.body?.updatedAt !== sp.updatedAt) return reply.code(409).send({ error: 'changed' });
    let profile: Profile;
    try {
      profile = parseProfile(req.body.profile);
    } catch (e) {
      if (e instanceof ProfileError) return reply.code(400).send({ error: e.message });
      throw e;
    }
    const saved = saveProfile(sp.slug, profile, sp.token);
    try {
      writeProfileFile(sp.slug, profile);
    } catch (e) {
      log.error(`profile file for "${sp.slug}" not written`, e);
    }
    log.info(`profile "${sp.slug}" saved from the editor`);
    return { updatedAt: saved.updatedAt, rows: editorRows(sp.slug) };
  });

  // First items of a catalog, for the poster strip of each row.
  app.get<{ Params: { slug: string; type: string; id: string } }>('/api/profiles/:slug/preview/:type/:id', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const lp = sp && loadProfile(sp.token);
    if (!lp) return reply.code(404).send({ error: 'not found' });
    const metas = await getCatalog(lp, req.params.type, req.params.id, {});
    if (!metas) return reply.code(404).send({ error: 'not found' });
    reply.header('Cache-Control', 'private, max-age=300');
    return {
      metas: metas.slice(0, PREVIEW_MAX).map((m) => ({ id: m.id, name: m.name, poster: smallPoster(m.poster), year: m.releaseInfo })),
    };
  });

  // Predefined catalogs and streaming services, for the "new row" picker.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/builtins', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    reply.header('Cache-Control', 'private, max-age=300');
    return {
      catalogs: listBuiltins(sp.profile.language),
      services: Object.entries(SERVICES).map(([key, s]) => ({ key, label: s.label })),
    };
  });

  // Preview of a row as edited, before saving: `catalogs` is the editor's draft (merged rows may use unsaved rows).
  app.post<{ Params: { slug: string }; Body: { catalogs?: unknown; type?: unknown; id?: unknown } }>(
    '/api/profiles/:slug/preview',
    async (req, reply) => {
      const sp = getProfileBySlug(req.params.slug);
      if (!sp) return reply.code(404).send({ error: 'not found' });
      const { type, id } = req.body ?? {};
      if (typeof type !== 'string' || typeof id !== 'string') return reply.code(400).send({ error: 'type and id required' });
      let profile: Profile;
      try {
        profile = validateProfile({ ...sp.profile, catalogs: req.body.catalogs });
      } catch (e) {
        if (e instanceof ProfileError) return reply.code(400).send({ error: e.message });
        throw e;
      }
      const resolved = resolveProfile(profile);
      const off = resolved.unavailable.find((u) => u.id === id && u.type === type);
      if (off) return reply.code(422).send({ error: off.reason });
      const metas = await previewCatalog({ ...sp, profile, ...resolved }, type, id, PREVIEW_MAX);
      if (!metas) return reply.code(404).send({ error: 'not found' });
      return { metas: metas.map((m) => ({ id: m.id, name: m.name, poster: smallPoster(m.poster), year: m.releaseInfo })) };
    },
  );

  // Covers of the saved folders without an image of their own (drawn by MyShelf), by folder ID. Covers are computed
  // in the background: until they are ready the answer is partial and says so.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/covers', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const lp = sp && loadProfile(sp.token);
    if (!lp) return reply.code(404).send({ error: 'not found' });
    const covers = await folderCoversQuick(lp, 8000);
    const out: Record<string, string> = {};
    for (const [id, c] of Object.entries(covers)) out[id] = /^https?:/.test(c.cover) ? smallBackdrop(c.cover) : `/covers/${c.cover}`;
    const pending = (lp.profile.collections ?? []).some((col) =>
      col.folders.some((f) => !(f.coverImageUrl || f.customCoverImageUrl || f.coverEmoji) && f.catalogSources.length > 0 && !out[f.id]),
    );
    return { covers: out, pending };
  });

  // API keys: which are set and where from, never the key itself.
  const keyStatus = (name: KeyName) => ({ source: keySource(name), hint: keyHint(getKey(name)) });
  app.get('/api/keys', async () => Object.fromEntries(KEY_NAMES.map((n) => [n, keyStatus(n)])));

  // Set (after checking it with the service) or clear a key. A key the service refuses is not saved; when the service
  // can't be reached the key is saved anyway and the answer says it was not verified.
  app.put<{ Params: { name: string }; Body: { value?: unknown } }>('/api/keys/:name', async (req, reply) => {
    const name = req.params.name as KeyName;
    if (!KEY_NAMES.includes(name)) return reply.code(404).send({ error: 'not found' });
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
    if (/\s/.test(value) || value.length > 1000) return reply.code(400).send({ error: 'invalid' });
    let check: 'ok' | 'unreachable' | undefined;
    if (value) {
      const r = await checkKey(name, value);
      if (r === 'invalid') return reply.code(422).send({ error: 'invalid' });
      check = r;
    }
    setKey(name, value);
    forgetLoaded();
    log.info(`API key "${name}" ${value ? 'set' : 'cleared'} from the editor`);
    return { ...keyStatus(name), ...(check ? { check } : {}) };
  });

  // Check the key in use (editor's or .env).
  app.post<{ Params: { name: string } }>('/api/keys/:name/check', async (req, reply) => {
    const name = req.params.name as KeyName;
    if (!KEY_NAMES.includes(name)) return reply.code(404).send({ error: 'not found' });
    const value = getKey(name);
    return { check: value ? await checkKey(name, value) : 'missing' };
  });

  // New profile: empty, or from a JSON file (our format or an Xperience export). An existing slug is replaced only
  // when asked (its token, and so its install URL, stays the same).
  app.post<{ Body: { name?: unknown; language?: unknown; region?: unknown; data?: unknown; replace?: unknown } }>(
    '/api/profiles',
    async (req, reply) => {
      const b = req.body ?? {};
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      let profile: Profile;
      try {
        profile = b.data !== undefined
          ? parseProfile(b.data, { ...(name ? { name } : {}), ...(typeof b.region === 'string' ? { region: b.region } : {}) })
          : parseProfile({ name, language: b.language, region: b.region, catalogs: [] });
      } catch (e) {
        if (e instanceof ProfileError) return reply.code(400).send({ error: e.message });
        throw e;
      }
      const slug = slugify(profile.name);
      const existing = getProfileBySlug(slug);
      if (existing && b.replace !== true) return reply.code(409).send({ error: 'exists', slug });
      const saved = saveProfile(slug, profile);
      cacheDelete(`cat:${slug}:`);
      try {
        writeProfileFile(slug, profile);
      } catch (e) {
        log.error(`profile file for "${slug}" not written`, e);
      }
      log.info(`profile "${slug}" ${existing ? 'replaced' : 'created'} from the editor`);
      return { slug, updatedAt: saved.updatedAt };
    },
  );
}
