// Editor API: profiles (read, save), catalog previews, server status. Mounted under /api, session required.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.ts';
import { KEY_NAMES, checkKey, getKey, keyHint, keys, setKey, type KeyName } from '../secrets.ts';
import { cacheDelete, forceRefresh } from '../cache.ts';
import { getCatalog, previewCatalog } from '../addon/catalog.ts';
import { folderCoversQuick } from '../addon/covers.ts';
import { listBuiltins, resolveBuiltin } from '../catalogs/registry.ts';
import { addonCatalogs } from '../sources/addon.ts';
import { SERVICES } from '../catalogs/services.ts';
import { MOVIE_GENRES, TV_GENRES } from '../catalogs/genres.ts';
import { publicBase } from '../addon/routes.ts';
import { log } from '../log.ts';
import { catalogKey, resolveProfile } from '../profile/resolve.ts';
import { deleteProfile, forgetLoaded, getProfileBySlug, installUrl, listProfiles, loadProfile, parseProfile, saveProfile, slugify } from '../profile/store.ts';
import { ProfileError, validateProfile } from '../profile/validate.ts';
import type { Kind, MetaPreview, Profile } from '../types.ts';
import { VERSION } from '../version.ts';
import { animeListStatus } from '../anime/mapping.ts';
import { imdbEpisodesStatus } from '../imdb/episodes.ts';
import { getMeta } from '../meta/index.ts';
import { tmdbGet } from '../sources/tmdb.ts';
import { searchRanked } from '../sources/search.ts';
import { catalogFailure, catalogLastGood, clientStatus, collectionsHash, collectionsServed, sourcesStatus, startedAt } from '../status.ts';
import { buildCollections } from '../addon/manifest.ts';
import { NuvioError, type PushProgress, nuvioAccounts, nuvioAddAccount, nuvioProfiles, nuvioPush, nuvioRemoveAccount, nuvioTargets } from '../nuvio.ts';
import { recordCollectionsServed } from '../status.ts';

const PREVIEW_MAX = 20;

/** Starter profile offered by the setup wizard (examples/profile.json, also in the Docker image). */
const EXAMPLE = fileURLToPath(new URL('../../examples/profile.json', import.meta.url));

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
 * too, with the token, so the files alone are a full backup (the install address survives a lost database).
 */
function writeProfileFile(slug: string, profile: Profile, token: string): void {
  const dir = path.join(config.dataDir, 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  const file = profileFile(slug) ?? path.join(dir, `${slug}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ token, ...profile }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** When collections.json was last fetched, and whether the collections changed since. */
function collectionsSync(slug: string, token: string): { at: number; current: boolean } | null {
  const served = collectionsServed(slug);
  const lp = loadProfile(token);
  if (!served || !lp) return null;
  return { at: served.at, current: served.hash === collectionsHash(buildCollections(lp)) };
}

/** Where each catalog is used in the collections: "Collection › Folder". */
function usage(profile: Profile): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of profile.collections ?? []) {
    for (const f of c.folders) {
      for (const s of f.catalogSources) {
        const k = catalogKey(s.type as Kind, s.catalogId);
        out.set(k, [...(out.get(k) ?? []), `${c.title} › ${f.title}`]);
      }
    }
  }
  return out;
}

/** Declared catalogs as the editor shows them: resolved name and source, or why they are off. */
function editorRows(slug: string) {
  const sp = getProfileBySlug(slug);
  if (!sp) return undefined;
  const lp = loadProfile(sp.token)!;
  const used = usage(sp.profile);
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
      usedIn: used.get(catalogKey(def.type, def.id)) ?? [],
    };
  });
}

export function apiRoutes(app: FastifyInstance): void {
  // Status page: sources, keys, anime list, and per profile the clients' last requests and failing rows.
  app.get('/api/status', async () => ({
    version: VERSION,
    startedAt,
    keys: { tmdb: keys.tmdb(), trakt: keys.trakt(), mdblist: keys.mdblist(), tvdb: keys.tvdb() },
    sources: sourcesStatus(),
    animeList: animeListStatus(),
    imdbEpisodes: imdbEpisodesStatus(),
    profiles: listProfiles().map((sp) => {
      const lp = loadProfile(sp.token)!;
      const failing = lp.catalogs
        .map((c) => ({ id: c.id, type: c.type, name: c.name, home: c.home, failure: catalogFailure(sp.slug, c.type, c.id), lastGood: catalogLastGood(sp.slug, c.type, c.id) }))
        .filter((c) => c.failure);
      return { slug: sp.slug, name: sp.profile.name, meta: sp.profile.meta !== false, ...clientStatus(sp.slug), failing, unavailable: lp.unavailable.length };
    }),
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
      collectionsSync: collectionsSync(sp.slug, sp.token),
      client: clientStatus(sp.slug),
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
      writeProfileFile(sp.slug, profile, sp.token);
    } catch (e) {
      log.error(`profile file for "${sp.slug}" not written`, e);
    }
    log.info(`profile "${sp.slug}" saved from the editor`);
    return { updatedAt: saved.updatedAt, rows: editorRows(sp.slug), collectionsSync: collectionsSync(sp.slug, sp.token) };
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

  // Catalogs of another addon (rows with the "addon" source), read here so that the browser needs no CORS.
  app.get<{ Querystring: { url?: string } }>('/api/addon-catalogs', async (req, reply) => {
    const url = req.query.url ?? '';
    if (!/^https?:\/\/[^/]+/.test(url)) return reply.code(400).send({ error: 'url' });
    try {
      return await addonCatalogs(url);
    } catch (e) {
      return reply.code(502).send({ error: (e as Error).message });
    }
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
  const keyStatus = (name: KeyName) => ({ set: Boolean(getKey(name)), hint: keyHint(getKey(name)) });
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

  // Rows of the starter example, shown by the setup wizard.
  app.get('/api/example', async () => {
    const ex = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')) as { catalogs?: Array<{ name?: string; type?: string; home?: boolean }> };
    return { rows: (ex.catalogs ?? []).filter((c) => c.home !== false).map((c) => ({ name: c.name ?? '', type: c.type ?? '' })) };
  });

  // New profile: empty, the starter example, or from a JSON file (our format or an Xperience export). An existing
  // slug is replaced only when asked (its token, and so its install URL, stays the same).
  app.post<{ Body: { name?: unknown; language?: unknown; region?: unknown; data?: unknown; example?: unknown; replace?: unknown } }>(
    '/api/profiles',
    async (req, reply) => {
      const b = req.body ?? {};
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      let profile: Profile;
      try {
        if (b.example === true) {
          const ex = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')) as Record<string, unknown>;
          profile = parseProfile({ ...ex, name: name || ex.name, language: b.language ?? ex.language, region: b.region ?? ex.region });
        } else profile = b.data !== undefined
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
        writeProfileFile(slug, profile, saved.token);
      } catch (e) {
        log.error(`profile file for "${slug}" not written`, e);
      }
      log.info(`profile "${slug}" ${existing ? 'replaced' : 'created'} from the editor`);
      return { slug, updatedAt: saved.updatedAt };
    },
  );

  // Status of every row: titles in the last good first page, when it was built, last failure.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/rows/status', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    return sp.profile.catalogs.map((c) => ({
      type: c.type,
      id: c.id,
      lastGood: catalogLastGood(sp.slug, c.type, c.id) ?? null,
      failure: catalogFailure(sp.slug, c.type, c.id) ?? null,
    }));
  });

  // Rebuild a row now, asking its sources again (posters and titles already known stay cached).
  app.post<{ Params: { slug: string; type: string; id: string } }>('/api/profiles/:slug/rows/:type/:id/refresh', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const lp = sp && loadProfile(sp.token);
    const { type, id } = req.params;
    if (!lp || !lp.byKey.has(catalogKey(type as Kind, id))) return reply.code(404).send({ error: 'not found' });
    const metas = await forceRefresh((k) => /^(cat|http|src):/.test(k), () => getCatalog(lp, type, id, {}));
    return {
      lastGood: catalogLastGood(sp.slug, type, id) ?? null,
      failure: catalogFailure(sp.slug, type, id) ?? null,
      metas: (metas ?? []).slice(0, PREVIEW_MAX).map((m) => ({ id: m.id, name: m.name, poster: smallPoster(m.poster), year: m.releaseInfo })),
    };
  });

  // Details page as the client gets it, for the "Details" page of the editor.
  app.get<{ Params: { slug: string; type: string; id: string } }>('/api/profiles/:slug/meta/:type/:id', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    const ctx = { language: sp.profile.language, region: sp.profile.region, episodes: sp.profile.episodes };
    const meta = await getMeta(req.params.type, req.params.id, ctx).catch((e) => {
      log.warn(`meta preview ${req.params.type}/${req.params.id} failed`, e);
      return undefined;
    });
    if (!meta) return reply.code(404).send({ error: 'not found' });
    return { meta };
  });

  // Title search for the details page: the profile's search rows, as a client shows them (one per search catalog).
  // Search turned off in the profile: films and series rows with the same ranking.
  app.get<{ Params: { slug: string }; Querystring: { q?: string } }>('/api/profiles/:slug/find', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const lp = sp && loadProfile(sp.token);
    const q = req.query.q?.trim();
    if (!sp || !lp) return reply.code(404).send({ error: 'not found' });
    if (!q) return { rows: [] };
    const row = (m: MetaPreview) => ({ type: m.type, id: m.id, name: m.name, year: m.releaseInfo?.slice(0, 4) || undefined, poster: m.poster });
    const searches = lp.catalogs.filter((c) => c.source.kind === 'search');
    if (searches.length) {
      const rows = await Promise.all(searches.map(async (c) => ({
        name: c.name,
        type: c.type,
        items: ((await getCatalog(lp, c.type, c.id, { search: q }).catch(() => undefined)) ?? []).map(row),
      })));
      return { rows: rows.filter((r) => r.items.length) };
    }
    const ctx = { language: sp.profile.language, region: sp.profile.region };
    const rows = await Promise.all((['movie', 'series'] as const).map(async (type) => ({
      name: '',
      type,
      items: (await searchRanked(type, q, ctx)).slice(0, 20).map(({ hit: h }) => ({
        type,
        id: `tmdb:${h.id}`,
        name: h.title ?? h.name ?? '',
        year: (h.release_date || h.first_air_date || '').slice(0, 4) || undefined,
        poster: h.poster_path ? `https://image.tmdb.org/t/p/w185${h.poster_path}` : undefined,
      })),
    })));
    return { rows: rows.filter((r) => r.items.length) };
  });

  // Delete a profile. Its file goes to <data>/profiles/deleted/ (a backup), its cached rows are dropped.
  app.delete<{ Params: { slug: string } }>('/api/profiles/:slug', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    if (listProfiles().length <= 1) return reply.code(409).send({ error: 'last' });
    const file = profileFile(sp.slug);
    if (file) {
      const dir = path.join(config.dataDir, 'profiles', 'deleted');
      fs.mkdirSync(dir, { recursive: true });
      fs.renameSync(file, path.join(dir, `${sp.slug}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`));
    }
    deleteProfile(sp.slug);
    cacheDelete(`cat:${sp.slug}:`);
    cacheDelete(`lg:${sp.slug}:`);
    log.info(`profile "${sp.slug}" deleted from the editor`);
    return { ok: true };
  });

  // Nuvio accounts (Settings → Nuvio) and "Send to Nuvio" (Install). A refused Nuvio login answers 422, Nuvio down 502;
  // never 401, which means the editor's own session.
  const nuvioFail = (reply: import('fastify').FastifyReply, e: unknown) => {
    if (!(e instanceof NuvioError)) throw e;
    const status = e.code === 'auth' ? 409 : e.code === 'invalid' ? 422 : 502;
    return reply.code(status).send({ error: e.code === 'api' ? e.message : e.code });
  };

  app.get('/api/nuvio', async () => ({ accounts: nuvioAccounts() }));

  app.post<{ Body: { email?: unknown; password?: unknown; server?: unknown; key?: unknown } }>('/api/nuvio/accounts', async (req, reply) => {
    const { email, password, server = '', key = '' } = req.body ?? {};
    if (typeof email !== 'string' || !email.trim() || email.length > 320 || typeof password !== 'string' || !password || password.length > 512) {
      return reply.code(400).send({ error: 'email and password required' });
    }
    if (typeof server !== 'string' || (server && !/^https:\/\/[^/\s]+[^\s]*$|^http:\/\/[^/\s]+[^\s]*$/.test(server.trim()))) return reply.code(400).send({ error: 'server' });
    if (typeof key !== 'string' || /\s/.test(key.trim()) || key.length > 1000) return reply.code(400).send({ error: 'key' });
    try {
      const account = await nuvioAddAccount(email.trim(), password, server.trim(), key.trim());
      return { account, accounts: nuvioAccounts() };
    } catch (e) {
      return nuvioFail(reply, e);
    }
  });

  app.post<{ Params: { id: string } }>('/api/nuvio/accounts/:id/unlink', async (req, reply) => {
    if (!(await nuvioRemoveAccount(req.params.id))) return reply.code(404).send({ error: 'not found' });
    return { accounts: nuvioAccounts() };
  });

  // Nuvio profiles of an account (avatars, names), for Settings.
  app.get<{ Params: { id: string } }>('/api/nuvio/accounts/:id/profiles', async (req, reply) => {
    if (!nuvioAccounts().some((a) => a.id === req.params.id)) return reply.code(404).send({ error: 'not found' });
    try {
      return { profiles: await nuvioProfiles(req.params.id) };
    } catch (e) {
      return nuvioFail(reply, e);
    }
  });

  // Install: every account with its Nuvio profiles (an account that fails says why), the chosen ones, the last send.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/nuvio', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    const accounts = await Promise.all(
      nuvioAccounts().map(async (a) => {
        if (a.expired) return { ...a, profiles: [] };
        try {
          return { ...a, profiles: await nuvioProfiles(a.id) };
        } catch (e) {
          if (!(e instanceof NuvioError)) throw e;
          return { ...a, expired: e.code === 'auth', profiles: [], ...(e.code === 'auth' ? {} : { error: e.message }) };
        }
      }),
    );
    return { accounts, ...nuvioTargets(sp.slug) };
  });

  // Progress of a push in course, per profile (read by the editor while it waits).
  const pushing = new Map<string, PushProgress>();
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/nuvio/progress', async (req) => pushing.get(req.params.slug) ?? {});

  app.post<{ Params: { slug: string }; Body: { targets?: unknown } }>('/api/profiles/:slug/nuvio', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const lp = sp && loadProfile(sp.token);
    if (!lp) return reply.code(404).send({ error: 'not found' });
    const raw = req.body?.targets;
    const ids = new Set(nuvioAccounts().map((a) => a.id));
    if (!Array.isArray(raw) || !raw.length || raw.length > 60) return reply.code(400).send({ error: 'targets' });
    const targets: Array<{ account: string; profile: number }> = [];
    for (const t of raw as Array<{ account?: unknown; profile?: unknown }>) {
      if (typeof t?.account !== 'string' || !ids.has(t.account) || !Number.isInteger(t.profile) || (t.profile as number) < 1 || (t.profile as number) > 6) {
        return reply.code(400).send({ error: 'targets' });
      }
      if (!targets.some((x) => x.account === t.account && x.profile === t.profile)) targets.push({ account: t.account, profile: t.profile as number });
    }
    if (pushing.has(sp.slug)) return reply.code(409).send({ error: 'busy' });
    pushing.set(sp.slug, { done: 0, total: 0 });
    let results;
    try {
      results = await nuvioPush(lp, targets, publicBase(req), (pr) => pushing.set(sp.slug, pr));
    } finally {
      pushing.delete(sp.slug);
    }
    if (results.some((r) => r.ok)) recordCollectionsServed(sp.slug, collectionsHash(buildCollections(lp)));
    return { results, accounts: nuvioAccounts(), ...nuvioTargets(sp.slug) };
  });

  // Choices for the guided TMDB discover form: genres in the profile's language, streaming services' provider IDs.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/discover-options', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    const genres = async (t: 'movie' | 'tv', fallback: Array<[number, string]>) => {
      try {
        const r = await tmdbGet<{ genres: Array<{ id: number; name: string }> }>(`/genre/${t}/list`, { language: sp.profile.language }, 7 * 86400);
        return r.genres;
      } catch {
        return fallback.map(([id, name]) => ({ id, name }));
      }
    };
    return {
      genres: { movie: await genres('movie', MOVIE_GENRES), series: await genres('tv', TV_GENRES) },
      services: Object.values(SERVICES).map((s) => ({ label: s.label, provider: String(s.provider) })),
    };
  });
}
