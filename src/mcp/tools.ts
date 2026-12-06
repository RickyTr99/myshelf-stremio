// MCP tools: reading (profiles, search, title details, previews, predefined catalogs, discover choices, other addons'
// catalogs, versions) and editing (rows, collections, folders, settings, several changes at once, whole profile,
// restore a version, new profile) and actions (refresh a row, send to Nuvio, server status). Edits save at once
// (src/mcp/edit.ts); edits, actions and failures go to the AI log of the status page (src/mcp/log.ts). Answers are compact JSON (text, and
// structured content); errors of the shared actions become tool errors with a short reason the model can act on.
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/server';
import { ActionError } from '../actions/errors.ts';
import { pushProgress, sendToNuvio } from '../actions/nuvio.ts';
import { refreshRow } from '../actions/rows.ts';
import { discoverOptions } from '../actions/discover.ts';
import { savedRowPreview, previewRow } from '../actions/preview.ts';
import { createProfileAction, editorRows, requireProfile, restoreVersionAction, saveProfileAction } from '../actions/profiles.ts';
import { config } from '../config.ts';
import { listBuiltins } from '../catalogs/registry.ts';
import { log } from '../log.ts';
import { getMeta } from '../meta/index.ts';
import { NuvioError, nuvioAccounts, nuvioProfiles, nuvioTargets } from '../nuvio.ts';
import { installUrl, listProfiles, loadProfile } from '../profile/store.ts';
import { keys } from '../secrets.ts';
import { catalogFailure, catalogLastGood, sourcesStatus } from '../status.ts';
import { ProfileError } from '../profile/validate.ts';
import { getVersion, listVersions } from '../profile/versions.ts';
import { aiSeen, editorDirty } from './activity.ts';
import { editProfile, OPS, parseChange, type Change, type OpName } from './edit.ts';
import { recordAiAction } from './log.ts';
import { addonCatalogs } from '../sources/addon.ts';
import { searchRanked } from '../sources/search.ts';
import type { CatalogDef, Kind, MetaPreview, SourceDef } from '../types.ts';

type Json = Record<string, unknown>;

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: false } as const;
const EDIT = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;
const ACTION = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true } as const;

const ok = (data: Json) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data });
const toolError = (text: string) => ({ content: [{ type: 'text' as const, text }], isError: true });

/** Run a tool body; expected failures (bad input, unknown profile or row, source unavailable) become tool errors. */
async function runTool(name: string, fn: () => Promise<Json> | Json) {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof ActionError) return toolError(`${e.code}: ${e.message}`);
    if (e instanceof ProfileError) return toolError(`invalid: ${e.message}`);
    log.warn(`mcp: ${name} failed`, e);
    return toolError(`error: ${(e as Error).message || 'failed'}`);
  }
}

/** The profile a tool works on: the given slug, or the only one. */
function resolveSlug(slug?: string): string {
  if (slug) return requireProfile(slug).slug;
  const all = listProfiles();
  if (all.length === 1) return all[0]!.slug;
  throw new ActionError('invalid', `profile required, one of: ${all.map((p) => p.slug).join(', ')}`);
}

/** "movie:genre_horror_movies" → type and ID. */
function parseRow(row: string): { type: Kind; id: string } {
  const m = /^(movie|series):(.+)$/.exec(row);
  if (!m) throw new ActionError('invalid', 'row: "<movie|series>:<id>"');
  return { type: m[1] as Kind, id: m[2]! };
}

const rowName = (type: string, id: string) => `${type}:${id}`;
const year = (m: { releaseInfo?: string }) => m.releaseInfo?.slice(0, 4) || undefined;
const titleItem = (m: MetaPreview) => ({ id: m.id, title: m.name, year: year(m) });

const profileArg = z.string().optional().describe('Profile slug (see list_profiles); may be left out when there is only one profile');
const typeArg = z.enum(['movie', 'series']);

const SOURCE_HELP = `Row source, as stored in the profile. Kinds:
- {"kind":"tmdb","path":"/discover/movie","params":{"with_genres":"27","primary_release_date.gte":"2000-01-01","vote_average.gte":6.5,"vote_count.gte":200,"sort_by":"popularity.desc"}} (any TMDB list path: /discover/movie, /discover/tv, /trending/movie/week, /movie/top_rated…; params may use $today, $today-30d, $today+1w, $today-6m, $region; genre and provider IDs from discover_options; providers need "watch_region":"$region")
- {"kind":"list","items":["tt0111161","tmdb:603"]} (hand-picked titles in order, IDs from search_titles, max 500)
- {"kind":"builtin","id":"genre_horror_movies"} (a predefined catalog from list_builtins; it keeps its ID as row ID)
- {"kind":"tmdb_collections","ids":[10,1241]}, {"kind":"trakt","path":"/movies/trending","params":{"genres":"horror,thriller","years":"2015-2026","languages":"en","ratings":"70-100"}} (params optional, Trakt list filters), {"kind":"mdblist","listId":123},
  {"kind":"chart","service":"netflix"}, {"kind":"addon","url":"https://…/manifest.json","catalog":"<id>"} (see list_addon_catalogs),
  {"kind":"merged","members":["<row id>",…],"strategy":"interleave"|"sequential"},
  {"kind":"foryou"} (picked from the watch history and a daily sample of the library of each Nuvio profile the addon is sent to: different on every profile, empty elsewhere; or the predefined foryou_movies / foryou_series),
  {"kind":"foryou","because":1} ("Because you watched X": row 1-5, X drawn from the profile's history every day and put in the row name; predefined foryou_because_1_movies…)`;

const EDITOR_WARNING = 'The user has unsaved changes to this profile open in the MyShelf editor: tell them you changed it, so that they reload instead of saving over your changes.';

/** "someone@example.com" → "so…@example.com": enough to tell accounts apart. */
const maskEmail = (email: string) => email.replace(/^([^@]{0,2})[^@]*(@.*)?$/, (_, a: string, d = '') => `${a}…${d}`);

const iso = (ms?: number) => (ms ? new Date(ms).toISOString() : undefined);

/**
 * client: the name the editor shows for this AI client while it works on a profile. base: public address of this
 * server (addon URL and covers sent to Nuvio). The server is built for each request, so the state here is per call.
 */
export function registerTools(server: McpServer, client = 'AI', base = config.baseUrl): void {
  let current: string | undefined;
  // Every tool that names a profile marks the client as working on it (the editor's Home shows it).
  const profileSlug = (slug?: string): string => {
    const s = resolveSlug(slug);
    aiSeen(s, client);
    current = s;
    return s;
  };
  // runTool, plus the AI log: every call of a tool that changes something (logged), and every failure.
  const run = async (name: string, fn: () => Promise<Json> | Json, logged = false) => {
    const result = await runTool(name, fn);
    if (logged || 'isError' in result) {
      recordAiAction({ at: Date.now(), client, tool: name, profile: current, ok: !('isError' in result), ...('isError' in result ? { error: result.content[0]!.text } : {}) });
    }
    return result;
  };
  /** After a save: mark it, and warn the model when the editor has unsaved changes on the same profile. */
  const saved = <T extends Json>(slug: string, result: T): T => {
    aiSeen(slug, client, true);
    return editorDirty(slug) ? { ...result, warning: EDITOR_WARNING } : result;
  };

  server.registerTool('list_profiles', {
    title: 'List profiles',
    description: 'Profiles on this MyShelf server (each one is a separate addon installation with its own home).',
    inputSchema: z.object({}),
    annotations: READ,
  }, () => run('list_profiles', () => ({
    profiles: listProfiles().map((p) => ({
      slug: p.slug,
      name: p.profile.name,
      language: p.profile.language,
      region: p.profile.region,
      rows: p.profile.catalogs.length,
      collections: p.profile.collections?.length ?? 0,
      updatedAt: new Date(p.updatedAt).toISOString(),
    })),
  })));

  server.registerTool('get_profile', {
    title: 'Get profile',
    description: 'Rows (home order, hidden ones with home:false), collections and settings of a profile. full:true returns the whole stored JSON instead.',
    inputSchema: z.object({ profile: profileArg, full: z.boolean().optional() }),
    annotations: READ,
  }, ({ profile, full }) => run('get_profile', () => {
    const sp = requireProfile(profileSlug(profile));
    const busy = editorDirty(sp.slug) ? { editorHasUnsavedChanges: true } : {};
    if (full) return { slug: sp.slug, updatedAt: new Date(sp.updatedAt).toISOString(), ...busy, profile: sp.profile as unknown as Json };
    const state = new Map((editorRows(sp.slug) ?? []).map((r) => [rowName(r.type, r.id), r]));
    const p = sp.profile;
    return {
      slug: sp.slug,
      updatedAt: new Date(sp.updatedAt).toISOString(),
      ...busy,
      settings: { name: p.name, language: p.language, region: p.region, search: p.search ?? { enabled: true, anime: true }, meta: p.meta !== false, episodes: p.episodes ?? 'tmdb' },
      rows: p.catalogs.map((c: CatalogDef) => {
        const r = state.get(rowName(c.type, c.id));
        return {
          row: rowName(c.type, c.id),
          name: r?.name ?? c.name,
          home: c.home !== false,
          source: c.source.kind === 'builtin' ? { kind: 'builtin', resolvesTo: r?.kind } : c.source,
          ...(c.shuffle ? { shuffle: c.shuffle } : {}),
          ...(c.refreshHours ? { refreshHours: c.refreshHours } : {}),
          ...(c.dedupe ? { dedupe: true } : {}),
          ...(c.hideUnreleased ? { hideUnreleased: true } : {}),
          ...(c.posterShape ? { posterShape: c.posterShape } : {}),
          ...(r && !r.available ? { unavailable: r.reason ?? 'unavailable' } : {}),
          ...(r?.usedIn.length ? { usedIn: r.usedIn } : {}),
        };
      }),
      collections: (p.collections ?? []).map((c) => ({
        id: c.id,
        title: c.title,
        homePosition: c.homePosition ?? null,
        ...(c.pinToTop ? { pinToTop: true } : {}),
        folders: c.folders.map((f) => ({ id: f.id, title: f.title, rows: f.catalogSources.map((s) => rowName(s.type, s.catalogId)) })),
      })),
    };
  }));

  server.registerTool('search_titles', {
    title: 'Search titles',
    description: 'Find films or series by title (also "title year", an actor or director name, an IMDb ID or link). Returns real IDs (tmdb:…) to use in list rows; never invent IDs.',
    inputSchema: z.object({ query: z.string().min(1).max(200), type: typeArg.optional().describe('Only films or only series (default both)'), profile: profileArg }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ query, type, profile }) => run('search_titles', async () => {
    const sp = requireProfile(profileSlug(profile));
    const ctx = { language: sp.profile.language, region: sp.profile.region };
    const types: Kind[] = type ? [type] : ['movie', 'series'];
    const results = (await Promise.all(types.map(async (t) => (await searchRanked(t, query, ctx)).map((r) => ({ ...r, type: t })))))
      .flat()
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .map(({ hit: h, type: t }) => ({
        id: `tmdb:${h.id}`,
        type: t,
        title: h.title ?? h.name ?? '',
        ...((h.original_title ?? h.original_name) && (h.original_title ?? h.original_name) !== (h.title ?? h.name) ? { originalTitle: h.original_title ?? h.original_name } : {}),
        year: (h.release_date || h.first_air_date || '').slice(0, 4) || undefined,
        votes: h.vote_count ?? 0,
      }));
    return { results };
  }));

  server.registerTool('get_title', {
    title: 'Get title',
    description: 'Details of a film or series (as the profile shows them): title, year, genres, plot, rating, main cast, director, seasons.',
    inputSchema: z.object({ id: z.string().describe('tt…, tmdb:… (from search_titles), kitsu:…'), type: typeArg, profile: profileArg }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ id, type, profile }) => run('get_title', async () => {
    const sp = requireProfile(profileSlug(profile));
    const m = await getMeta(type, id, { language: sp.profile.language, region: sp.profile.region, episodes: sp.profile.episodes });
    if (!m) throw new ActionError('not_found', 'title not found');
    const seasons = new Map<number, number>();
    for (const v of m.videos ?? []) if (v.season && v.season > 0) seasons.set(v.season, (seasons.get(v.season) ?? 0) + 1);
    return {
      id: m.imdb_id ?? m.id,
      type,
      title: m.name,
      year: year(m),
      ...(m.releaseInfo ? { releaseInfo: m.releaseInfo } : {}),
      genres: m.genres ?? [],
      plot: m.description ?? '',
      ...(m.imdbRating ? { rating: m.imdbRating } : {}),
      ...(m.runtime ? { runtime: m.runtime } : {}),
      ...(m.status ? { status: m.status } : {}),
      ...(m.country ? { country: m.country } : {}),
      cast: (m.cast ?? []).slice(0, 10),
      ...(m.director?.length ? { director: m.director } : {}),
      ...(seasons.size ? { seasons: [...seasons].sort((a, b) => a[0] - b[0]).map(([season, episodes]) => ({ season, episodes })) } : {}),
    };
  }));

  server.registerTool('preview_row', {
    title: 'Preview row',
    description: `First titles of a row as clients get them. Either "row" (a saved row, or a predefined catalog from list_builtins) or "source" + "type" (try a source before adding a row). Fails with the reason when the source can't run (e.g. a missing API key).\n${SOURCE_HELP}`,
    inputSchema: z.object({
      profile: profileArg,
      row: z.string().optional().describe('"<movie|series>:<id>" of a saved row'),
      source: z.record(z.string(), z.unknown()).optional().describe('A row source to try (see above)'),
      type: typeArg.optional().describe('Type of the row to try, with source'),
    }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ profile, row, source, type }) => run('preview_row', async () => {
    const slug = profileSlug(profile);
    if (row) {
      const r = parseRow(row);
      const sp = requireProfile(slug);
      if (sp.profile.catalogs.some((c) => c.type === r.type && c.id === r.id)) return { row, titles: (await savedRowPreview(slug, r.type, r.id)).map(titleItem) };
      // A predefined catalog not in the profile yet (from list_builtins).
      const catalogs = [...sp.profile.catalogs, { id: r.id, type: r.type, name: '', source: { kind: 'builtin' as const } }];
      return { row, titles: (await previewRow(slug, catalogs, r.type, r.id)).map(titleItem) };
    }
    if (!source || !type) throw new ActionError('invalid', 'give row, or source and type');
    const sp = requireProfile(slug);
    if (source.kind === 'builtin') {
      const bid = String(source.id ?? '');
      const catalogs = [...sp.profile.catalogs.filter((c) => !(c.type === type && c.id === bid)), { id: bid, type, name: '', source: { kind: 'builtin' as const } }];
      return { titles: (await previewRow(slug, catalogs, type, bid)).map(titleItem) };
    }
    const id = '__preview';
    const catalogs = [...sp.profile.catalogs.filter((c) => !(c.type === type && c.id === id)), { id, type, name: 'Preview', source: source as unknown as SourceDef }];
    return { titles: (await previewRow(slug, catalogs, type, id)).map(titleItem) };
  }));

  server.registerTool('list_builtins', {
    title: 'List predefined catalogs',
    description: 'Predefined catalogs that can be added as rows with source {"kind":"builtin"} (the row ID is the catalog ID): TMDB lists, genres, studios, franchises, networks, streaming services, top 10 charts, Trakt, anime.',
    inputSchema: z.object({
      profile: profileArg,
      family: z.enum(['tmdb', 'genre', 'studio', 'franchise', 'network', 'service', 'chart', 'trakt', 'anime']).optional(),
      type: typeArg.optional(),
    }),
    annotations: READ,
  }, ({ profile, family, type }) => run('list_builtins', () => {
    const sp = requireProfile(profileSlug(profile));
    return {
      catalogs: listBuiltins(sp.profile.language)
        .filter((b) => (!family || b.family === family) && (!type || b.type === type))
        .map((b) => ({ row: rowName(b.type, b.id), name: b.name, family: b.family })),
    };
  }));

  server.registerTool('discover_options', {
    title: 'Discover options',
    description: 'IDs for TMDB /discover rows: genres (names in the profile language) for films and series, and streaming services with their watch provider IDs, ready-made topics (TMDB keyword IDs for with_keywords, e.g. documentary sub-genres).',
    inputSchema: z.object({ profile: profileArg }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ profile }) => run('discover_options', async () => ({
    ...(await discoverOptions(profileSlug(profile))),
    params: {
      movie: ['with_genres', 'without_genres', 'with_keywords', 'without_keywords', 'with_original_language', 'primary_release_date.gte', 'primary_release_date.lte', 'vote_average.gte', 'vote_count.gte', 'with_runtime.gte', 'with_watch_providers', 'watch_region', 'with_companies', 'sort_by'],
      series: ['with_genres', 'without_genres', 'with_keywords', 'without_keywords', 'with_original_language', 'first_air_date.gte', 'first_air_date.lte', 'vote_average.gte', 'vote_count.gte', 'with_watch_providers', 'watch_region', 'with_networks', 'sort_by'],
      notes: 'with_genres "27,53" = all of them, "27|53" = any (same for with_keywords and with_original_language "en|it"). sort_by e.g. popularity.desc, vote_average.desc, primary_release_date.desc. Dates may be relative: $today-1y.',
    },
  })));

  server.registerTool('list_addon_catalogs', {
    title: 'List addon catalogs',
    description: "Catalogs of another Stremio addon (from its manifest URL), for rows with source {\"kind\":\"addon\"}.",
    inputSchema: z.object({ url: z.string().describe('https://…/manifest.json') }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ url }) => run('list_addon_catalogs', async () => {
    if (!/^https?:\/\/[^/]+/.test(url)) throw new ActionError('invalid', 'url: http(s) manifest address');
    return await addonCatalogs(url);
  }));

  server.registerTool('list_versions', {
    title: 'List versions',
    description: 'Earlier versions of a profile, newest first: when and by whom each was saved, size, and the AI changes made after it. restore_version goes back to one.',
    inputSchema: z.object({ profile: profileArg }),
    annotations: READ,
  }, ({ profile }) => run('list_versions', () => ({
    versions: listVersions(profileSlug(profile)).map((v) => ({
      version: v.id,
      savedAt: new Date(v.savedAt).toISOString(),
      savedBy: v.author,
      replacedAt: new Date(v.replacedAt).toISOString(),
      replacedBy: v.replacedBy,
      rows: v.summary.rows,
      collections: v.summary.collections,
      ...(v.notes.length ? { aiChangesAfter: v.notes } : {}),
    })),
  })));

  // Edits: one tool per operation, the same operations in apply_changes.
  for (const [name, o] of Object.entries(OPS) as [OpName, (typeof OPS)[OpName]][]) {
    server.registerTool(name, {
      title: o.title,
      description: `${o.description} Saves at once; the answer has the version that undoes it.${name === 'add_row' || name === 'update_row' ? `\n${SOURCE_HELP}` : ''}`,
      inputSchema: z.object({ profile: profileArg, ...o.args }),
      annotations: { ...EDIT, destructiveHint: 'destructive' in o && o.destructive === true },
    }, (input: Record<string, unknown>) => run(name, () => {
      const { profile, ...args } = input;
      const slug = profileSlug(profile as string | undefined);
      return saved(slug, editProfile(slug, [{ op: name, args }]) as unknown as Json);
    }, true));
  }

  server.registerTool('apply_changes', {
    title: 'Apply changes',
    description: `Several edits in one save, in order: all of them or none (the first invalid one is reported). Each change is {"op":"<tool name>", …that tool's arguments without profile}, ops: ${Object.keys(OPS).join(', ')}. Use it for bigger requests ("redo the home like this"). Rows added earlier in the list can be used by later changes (IDs: see add_row).`,
    inputSchema: z.object({
      profile: profileArg,
      changes: z.array(z.record(z.string(), z.unknown())).min(1).max(100).describe('e.g. [{"op":"add_row","type":"movie","name":"Korean thrillers","source":{…}},{"op":"move_row","row":"movie:korean_thrillers_movies","after":"top"}]'),
    }),
    annotations: { ...EDIT, destructiveHint: true },
  }, ({ profile, changes }) => run('apply_changes', () => {
    const parsed: Change[] = changes.map((c, i) => parseChange(c, i));
    const slug = profileSlug(profile);
    return saved(slug, editProfile(slug, parsed) as unknown as Json);
  }, true));

  server.registerTool('replace_profile', {
    title: 'Replace profile',
    description: 'Save a whole profile JSON (as get_profile full:true returns it) over the current one, for changes the other tools do not cover. Saves at once; the answer has the version that undoes it.',
    inputSchema: z.object({ profile: profileArg, profile_json: z.record(z.string(), z.unknown()).describe('The whole profile: name, language, region, catalogs, collections…') }),
    annotations: { ...EDIT, destructiveHint: true },
  }, ({ profile, profile_json }) => run('replace_profile', () => {
    const done = saveProfileAction(profileSlug(profile), profile_json, { author: 'ai', note: 'replaced the whole profile' });
    const v = done.version != null ? getVersion(done.slug, done.version) : undefined;
    return saved(done.slug, {
      profile: done.slug,
      changed: done.version != null,
      ...(v ? { version: v.id, undoes: Math.max(1, v.changes) } : {}),
      updatedAt: new Date(done.updatedAt).toISOString(),
    });
  }, true));

  server.registerTool('restore_version', {
    title: 'Restore version',
    description: 'Go back to an earlier version of the profile (list_versions, or the version an edit returned): undoes the changes made after it. The replaced profile stays in the history, so this can be undone too.',
    inputSchema: z.object({ profile: profileArg, version: z.number().int().positive() }),
    annotations: { ...EDIT, destructiveHint: true },
  }, ({ profile, version }) => run('restore_version', () => {
    const done = restoreVersionAction(profileSlug(profile), version, { author: 'ai' });
    return saved(done.slug, {
      profile: done.slug,
      restored: version,
      changed: done.version != null,
      ...(done.version != null ? { version: done.version } : {}),
      updatedAt: new Date(done.updatedAt).toISOString(),
    });
  }, true));

  server.registerTool('create_profile', {
    title: 'Create profile',
    description: 'New profile (a separate addon installation with its own home): empty, or a copy of another profile. Returns its slug and install URL.',
    inputSchema: z.object({
      name: z.string().min(1).max(60),
      copy_from: z.string().optional().describe('Slug of a profile to copy'),
      language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional().describe('e.g. en-US (default: the copied profile\'s, or en-US)'),
      region: z.string().regex(/^[A-Z]{2}$/).optional().describe('e.g. US'),
    }),
    annotations: EDIT,
  }, ({ name, copy_from, language, region }) => run('create_profile', () => {
    const from = copy_from ? requireProfile(copy_from).profile : undefined;
    const made = createProfileAction(
      from ? { name, region, data: { ...from, name, ...(language ? { language } : {}) } } : { name, language, region },
      'ai',
    );
    aiSeen(made.slug, client, true);
    current = made.slug;
    return { profile: made.slug, name: made.profile.name, rows: made.profile.catalogs.length, install_url: installUrl(made.token, base) };
  }, true));

  server.registerTool('refresh_row', {
    title: 'Refresh row',
    description: 'Rebuild a row now, asking its source again (like "refresh now" in the editor). Returns its first titles, and the error if the source still fails.',
    inputSchema: z.object({ profile: profileArg, row: z.string().describe('"<movie|series>:<id>"') }),
    annotations: { ...ACTION, destructiveHint: false, idempotentHint: true },
  }, ({ profile, row }) => run('refresh_row', async () => {
    const slug = profileSlug(profile);
    const r = parseRow(row);
    const done = await refreshRow(slug, r.type, r.id);
    return {
      row,
      titles: done.metas.map(titleItem),
      ...(done.lastGood ? { lastGood: { titles: done.lastGood.count, at: iso(done.lastGood.at) } } : {}),
      ...(done.failure ? { failure: { message: done.failure.message, at: iso(done.failure.at), stale: done.failure.stale } } : {}),
    };
  }, true));

  server.registerTool('get_status', {
    title: 'Server status',
    description: 'How the server is doing: which API keys are set (never the keys), external sources with errors and quotas, and per profile the rows whose last refresh failed (served from their last good copy) and rows unavailable for a missing key.',
    inputSchema: z.object({}),
    annotations: READ,
  }, () => run('get_status', () => ({
    keys: { tmdb: keys.tmdb(), trakt: keys.trakt(), mdblist: keys.mdblist(), tvdb: keys.tvdb() },
    sources: Object.fromEntries(Object.entries(sourcesStatus()).map(([name, st]) => [name, {
      ok: st!.ok,
      errors: st!.errors,
      ...(st!.lastOk ? { lastOk: iso(st!.lastOk) } : {}),
      ...(st!.lastError ? { lastError: iso(st!.lastError), lastMessage: st!.lastMessage } : {}),
      ...(st!.quota ? { quota: { limit: st!.quota.limit, remaining: st!.quota.remaining } } : {}),
    }])),
    profiles: listProfiles().map((sp) => {
      const lp = loadProfile(sp.token)!;
      return {
        slug: sp.slug,
        failing: lp.catalogs.flatMap((c) => {
          const f = catalogFailure(sp.slug, c.type, c.id);
          if (!f) return [];
          const lg = catalogLastGood(sp.slug, c.type, c.id);
          return [{ row: rowName(c.type, c.id), name: c.name, message: f.message, at: iso(f.at), stale: f.stale, ...(lg ? { servingTitles: lg.count } : {}) }];
        }),
        unavailable: lp.unavailable.map((u) => ({ row: rowName(u.type, u.id), reason: u.reason })),
      };
    }),
  })));

  server.registerTool('list_nuvio_targets', {
    title: 'List Nuvio targets',
    description: 'Nuvio accounts linked in MyShelf (email shortened) with their profiles, the Nuvio profiles this MyShelf profile was last sent to, and how that send went. Targets for send_to_nuvio are {account, profile}.',
    inputSchema: z.object({ profile: profileArg }),
    annotations: { ...READ, openWorldHint: true },
  }, ({ profile }) => run('list_nuvio_targets', async () => {
    const slug = profileSlug(profile);
    const accounts = await Promise.all(nuvioAccounts().map(async (a) => {
      const head = { account: a.id, email: maskEmail(a.email), ...(a.server ? { server: a.server } : {}) };
      if (a.expired) return { ...head, expired: true, profiles: [] };
      try {
        return { ...head, profiles: (await nuvioProfiles(a.id)).map((p) => ({ profile: p.index, name: p.name })) };
      } catch (e) {
        if (!(e instanceof NuvioError)) throw e;
        return { ...head, ...(e.code === 'auth' ? { expired: true } : { error: e.message }), profiles: [] };
      }
    }));
    const { targets, pushed } = nuvioTargets(slug);
    return {
      accounts,
      lastTargets: targets,
      ...(pushed ? { lastSend: { at: iso(pushed.at), results: pushed.results } } : {}),
      ...(pushProgress(slug).total !== undefined ? { sending: true } : {}),
    };
  }));

  server.registerTool('send_to_nuvio', {
    title: 'Send to Nuvio',
    description: 'Push the saved profile to Nuvio profiles (like Install → Send to Nuvio): adds the addon if missing, replaces MyShelf\'s collections and its part of the home order. targets: [{account, profile}] from list_nuvio_targets; left out, the ones of the last send. Waits for the end (can take a minute) and returns the outcome per Nuvio profile (error "auth": that account needs a new login in the MyShelf editor, Settings → Nuvio). Ask the user before sending.',
    inputSchema: z.object({
      profile: profileArg,
      targets: z.array(z.object({ account: z.string(), profile: z.number().int().min(1).max(6) })).min(1).max(60).optional(),
    }),
    annotations: ACTION,
  }, ({ profile, targets }) => run('send_to_nuvio', async () => {
    const slug = profileSlug(profile);
    const chosen = targets ?? nuvioTargets(slug).targets;
    if (!chosen.length) throw new ActionError('invalid', 'no targets: choose them with list_nuvio_targets');
    if (pushProgress(slug).total !== undefined) throw new ActionError('busy', 'a send to Nuvio of this profile is already running');
    const results = await sendToNuvio(slug, chosen, base);
    return { profile: slug, results, ok: results.every((r) => r.ok) };
  }, true));
}
