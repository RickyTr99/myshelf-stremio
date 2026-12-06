// Editor API: profiles (read, save), catalog previews, server status. Mounted under /api, session required.
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { config } from '../config.ts';
import { KEY_NAMES, checkKey, getKey, keyHint, keys, setKey, type KeyName } from '../secrets.ts';
import { cacheDelete } from '../cache.ts';
import { folderCoversQuick } from '../addon/covers.ts';
import { listBuiltins, resolveBuiltin } from '../catalogs/registry.ts';
import { addonCatalogs } from '../sources/addon.ts';
import { SERVICES } from '../catalogs/services.ts';
import { getCatalog } from '../addon/catalog.ts';
import { publicBase } from '../addon/routes.ts';
import { log } from '../log.ts';
import { deleteProfile, forgetLoaded, getProfileBySlug, installUrl, listProfiles, loadProfile } from '../profile/store.ts';
import { getVersion, listVersions } from '../profile/versions.ts';
import type { MetaPreview } from '../types.ts';
import { VERSION } from '../version.ts';
import { animeListStatus } from '../anime/mapping.ts';
import { imdbEpisodesStatus } from '../imdb/episodes.ts';
import { getMeta } from '../meta/index.ts';
import { searchRanked } from '../sources/search.ts';
import { catalogFailure, catalogLastGood, clientStatus, sourcesStatus, startedAt } from '../status.ts';
import { NuvioError, nuvioAccounts, nuvioAddAccount, nuvioProfiles, nuvioRemoveAccount, nuvioRestoreSharing, nuvioTargets } from '../nuvio.ts';
import { ActionError, HTTP_STATUS } from '../actions/errors.ts';
import { EXAMPLE, collectionsSync, createProfileAction, editorRows, profileFile, restoreVersionAction, saveProfileAction, type CreateRequest } from '../actions/profiles.ts';
import { previewRow, savedRowPreview } from '../actions/preview.ts';
import { previewViewer, REFRESH_CHOICES, forYouRefreshHours, setForYouRefreshHours, viewersStatus } from '../foryou/index.ts';
import { refreshRow } from '../actions/rows.ts';
import { aiActions } from '../mcp/log.ts';
import { aiActive, editorSeen, forgetActivity } from '../mcp/activity.ts';
import { mcpEnabled } from '../mcp/server.ts';
import { enrichOne } from '../enrich.ts';
import { listItems } from '../sources/list.ts';
import { LIST_ITEM, LIST_MAX } from '../profile/validate.ts';
import { mapLimit } from '../util/async.ts';
import { pushProgress, sendToNuvio } from '../actions/nuvio.ts';
import { discoverOptions, keywordNames, searchKeywords } from '../actions/discover.ts';

/** The editor shows posters ~70px wide: ask TMDB for its smallest useful size. */
const smallPoster = (url?: string) => url?.replace(/(image\.tmdb\.org\/t\/p\/)w\d+\//, '$1w185/');

/** TMDB backdrops (w780/w1280) in the size the editor tiles need. */
const smallBackdrop = (url: string) => url.replace(/(image\.tmdb\.org\/t\/p\/)w\d+\//, '$1w300/');

const posterItem = (m: MetaPreview) => ({ id: m.id, name: m.name, poster: smallPoster(m.poster), year: m.releaseInfo });

/** An action's error as an HTTP answer; anything else is thrown on. */
function fail(reply: FastifyReply, e: unknown) {
  if (!(e instanceof ActionError)) throw e;
  return reply.code(HTTP_STATUS[e.code]).send({ error: e.message, ...e.data });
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
    ...(mcpEnabled() ? { ai: aiActions() } : {}),
    viewers: viewersStatus(),
    profiles: listProfiles().map((sp) => {
      const lp = loadProfile(sp.token)!;
      const failing = lp.catalogs
        .map((c) => ({ id: c.id, type: c.type, name: c.name, home: c.home, failure: catalogFailure(sp.slug, c.type, c.id), lastGood: catalogLastGood(sp.slug, c.type, c.id) }))
        .filter((c) => c.failure);
      return { slug: sp.slug, name: sp.profile.name, meta: sp.profile.meta !== false, ...clientStatus(sp.slug), failing, unavailable: lp.unavailable.length };
    }),
  }));

  // Nuvio profiles with "For you" picks, for the editor's preview picker (the default one first).
  app.get('/api/viewers', async () => {
    const preferred = previewViewer();
    const all = viewersStatus().filter((v) => v.at);
    return all.map(({ id, email, profile, name }) => ({ id, email, profile, name, preferred: id === preferred }));
  });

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

  // `?only=profile`: just the profile, its save time and the rows' names (Settings), without the rows' state.
  app.get<{ Params: { slug: string }; Querystring: { only?: string } }>('/api/profiles/:slug', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    if (req.query.only === 'profile') {
      const names = Object.fromEntries((editorRows(sp.slug) ?? []).map((r) => [`${r.type}:${r.id}`, r.name]));
      return { slug: sp.slug, updatedAt: sp.updatedAt, profile: sp.profile, names };
    }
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

  // Save the whole profile. `updatedAt` must match the stored one: two tabs (or the file, or an AI) can't overwrite each other.
  app.put<{ Params: { slug: string }; Body: { profile?: unknown; updatedAt?: unknown } }>('/api/profiles/:slug', async (req, reply) => {
    try {
      const saved = saveProfileAction(req.params.slug, req.body?.profile, { author: 'editor', expect: req.body?.updatedAt ?? null });
      return { updatedAt: saved.updatedAt, rows: editorRows(saved.slug), collectionsSync: collectionsSync(saved.slug, saved.token) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // When the profile was last saved, and by whom: the Home checks it to notice saves made elsewhere (an AI, another
  // tab). `undo` is the version that undoes that save.
  // Polled by an open Home: dirty=1 tells AI clients that the editor has unsaved changes; the answer says which AI
  // clients are working on the profile.
  app.get<{ Params: { slug: string }; Querystring: { dirty?: string } }>('/api/profiles/:slug/updated', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    if (req.query.dirty !== undefined) editorSeen(sp.slug, req.query.dirty === '1');
    const last = listVersions(sp.slug)[0];
    reply.header('Cache-Control', 'no-store');
    // AI saves close together share the version made before the first one.
    const undoes = last && (last.replacedAt === sp.updatedAt || (sp.author === 'ai' && last.replacedBy === 'ai' && !last.restore));
    return { updatedAt: sp.updatedAt, author: sp.author, undo: undoes ? last.id : null, ai: mcpEnabled() ? aiActive(sp.slug) : [] };
  });

  // Version history: the profile as it was before each save (newest first), and restoring one.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/versions', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    return { updatedAt: sp.updatedAt, author: sp.author, versions: listVersions(sp.slug) };
  });

  app.get<{ Params: { slug: string; id: string } }>('/api/profiles/:slug/versions/:id', async (req, reply) => {
    const v = getVersion(req.params.slug, Number(req.params.id));
    if (!v) return reply.code(404).send({ error: 'not found' });
    return v;
  });

  app.post<{ Params: { slug: string; id: string }; Body: { updatedAt?: unknown } }>('/api/profiles/:slug/versions/:id/restore', async (req, reply) => {
    try {
      const saved = restoreVersionAction(req.params.slug, Number(req.params.id), { author: 'editor', expect: req.body?.updatedAt ?? null });
      return { updatedAt: saved.updatedAt, version: saved.version ?? null };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // First items of a catalog, for the poster strip of each row.
  // ?viewer: "For you" rows as that Nuvio profile sees them.
  app.get<{ Params: { slug: string; type: string; id: string }; Querystring: { viewer?: string } }>('/api/profiles/:slug/preview/:type/:id', async (req, reply) => {
    try {
      const metas = await savedRowPreview(req.params.slug, req.params.type, req.params.id, typeof req.query.viewer === 'string' ? req.query.viewer : undefined);
      reply.header('Cache-Control', 'private, max-age=300');
      return { metas: metas.map(posterItem) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // Titles of a hand-picked list (rows with the "list" source), for the editor: name, year and poster of each ID.
  app.post<{ Params: { slug: string }; Body: { type?: unknown; ids?: unknown } }>('/api/profiles/:slug/titles', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    if (!sp) return reply.code(404).send({ error: 'not found' });
    const { type, ids } = req.body ?? {};
    if ((type !== 'movie' && type !== 'series') || !Array.isArray(ids) || ids.length > LIST_MAX || !ids.every((x) => typeof x === 'string' && LIST_ITEM.test(x))) {
      return reply.code(400).send({ error: 'type and ids required' });
    }
    const refs = listItems(ids as string[], type);
    const metas = await mapLimit(refs, 8, (r) => enrichOne(r, sp.profile.language).catch(() => undefined));
    return {
      items: (ids as string[]).map((id, i) => {
        const m = metas[i];
        return m ? { id, name: m.name, year: m.releaseInfo?.slice(0, 4), poster: smallPoster(m.poster) } : { id, missing: true };
      }),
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

  // A predefined catalog's source, so that the editor can turn it into a custom row ("Customize").
  app.get<{ Params: { slug: string; id: string } }>('/api/profiles/:slug/builtins/:id', async (req, reply) => {
    const sp = getProfileBySlug(req.params.slug);
    const b = sp && resolveBuiltin(req.params.id, sp.profile.language);
    if (!b) return reply.code(404).send({ error: 'not found' });
    return { type: b.type, name: b.name, source: b.source };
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
  app.post<{ Params: { slug: string }; Body: { catalogs?: unknown; type?: unknown; id?: unknown; viewer?: unknown } }>(
    '/api/profiles/:slug/preview',
    async (req, reply) => {
      const { type, id } = req.body ?? {};
      if (!getProfileBySlug(req.params.slug)) return reply.code(404).send({ error: 'not found' });
      if (typeof type !== 'string' || typeof id !== 'string') return reply.code(400).send({ error: 'type and id required' });
      try {
        const viewer = typeof req.body.viewer === 'string' ? req.body.viewer : undefined;
        return { metas: (await previewRow(req.params.slug, req.body.catalogs, type, id, undefined, viewer)).map(posterItem) };
      } catch (e) {
        return fail(reply, e);
      }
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
  app.post<{ Body: CreateRequest }>('/api/profiles', async (req, reply) => {
    try {
      const b = req.body ?? {};
      const saved = createProfileAction(b, b.data !== undefined ? 'import' : 'editor');
      return { slug: saved.slug, updatedAt: saved.updatedAt };
    } catch (e) {
      return fail(reply, e);
    }
  });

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
  app.post<{ Params: { slug: string; type: string; id: string }; Body: { viewer?: unknown } }>('/api/profiles/:slug/rows/:type/:id/refresh', async (req, reply) => {
    try {
      const viewer = typeof req.body?.viewer === 'string' ? req.body.viewer : undefined;
      const r = await refreshRow(req.params.slug, req.params.type, req.params.id, viewer);
      return { ...r, metas: r.metas.map(posterItem) };
    } catch (e) {
      return fail(reply, e);
    }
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
    forgetActivity(sp.slug);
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

  app.get('/api/nuvio', async () => ({ accounts: nuvioAccounts(), forYouHours: forYouRefreshHours() }));

  app.put<{ Body: { hours?: unknown } }>('/api/foryou', async (req, reply) => {
    const h = req.body?.hours;
    if (typeof h !== 'number' || !(REFRESH_CHOICES as readonly number[]).includes(h)) return reply.code(400).send({ error: 'invalid' });
    setForYouRefreshHours(h);
    return { forYouHours: h };
  });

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

  // Profiles separated from profile 1's addons ("Send to Nuvio"): put the old sharing and addon lists back.
  app.post<{ Params: { id: string } }>('/api/nuvio/accounts/:id/restore-sharing', async (req, reply) => {
    if (!nuvioAccounts().some((a) => a.id === req.params.id)) return reply.code(404).send({ error: 'not found' });
    try {
      if (!(await nuvioRestoreSharing(req.params.id))) return reply.code(404).send({ error: 'no backup' });
      return { accounts: nuvioAccounts() };
    } catch (e) {
      return nuvioFail(reply, e);
    }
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
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/nuvio/progress', async (req) => pushProgress(req.params.slug));

  app.post<{ Params: { slug: string }; Body: { targets?: unknown; unshare?: unknown } }>('/api/profiles/:slug/nuvio', async (req, reply) => {
    try {
      const results = await sendToNuvio(req.params.slug, req.body?.targets, publicBase(req), { unshare: req.body?.unshare === true });
      return { results, accounts: nuvioAccounts(), ...nuvioTargets(req.params.slug) };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // TMDB keywords for the discover form's topics: ?q= searches, ?ids= gives the names of the ones in a row.
  app.get<{ Querystring: { q?: string; ids?: string } }>('/api/keywords', async (req, reply) => {
    try {
      if (req.query.ids) return { keywords: await keywordNames(req.query.ids.split(',')) };
      return { keywords: await searchKeywords(req.query.q ?? '') };
    } catch (e) {
      return fail(reply, e);
    }
  });

  // Choices for the guided TMDB discover form: genres in the profile's language, streaming services' provider IDs.
  app.get<{ Params: { slug: string } }>('/api/profiles/:slug/discover-options', async (req, reply) => {
    try {
      return await discoverOptions(req.params.slug);
    } catch (e) {
      return fail(reply, e);
    }
  });
}
