// Catalog requests: source → references → (merge, shuffle) → enrichment → filters.
// Every response is cached; if a refresh fails or comes back empty, the last good response is served.
import { cacheGet, cacheSet, cached, outsideScopes, RejectedValue, trackStale } from '../cache.ts';
import { config } from '../config.ts';
import { enrich, stripInternal, type Enriched } from '../enrich.ts';
import { log } from '../log.ts';
import { recordCatalog, StaleData } from '../status.ts';
import { catalogKey, typeFromId, type ResolvedCatalog } from '../profile/resolve.ts';
import type { LoadedProfile } from '../profile/store.ts';
import { forYouRefs, forYouResult } from '../foryou/index.ts';
import { listAnimeAiring } from '../sources/anime.ts';
import { listAddon } from '../sources/addon.ts';
import { listChart } from '../sources/chart.ts';
import { listItems } from '../sources/list.ts';
import { listMdblist } from '../sources/mdblist.ts';
import { listTmdb, listTmdbCollections } from '../sources/tmdb.ts';
import { searchTitles } from '../sources/search.ts';
import { listTrakt } from '../sources/trakt.ts';
import type { Ctx, MetaPreview, Ref } from '../types.ts';
import { isoDate, isoWeek } from '../util/dates.ts';
import { seededShuffle } from '../util/random.ts';

/** How many titles a shuffled or merged catalog draws from. */
const POOL = 100;
/** Deduplicated rows leave out the first DEDUPE_DEPTH titles of each home row above them. */
export const DEDUPE_DEPTH = 20;

export interface CatalogExtra { skip?: string; genre?: string; search?: string }

const refKey = (r: Ref) => (r.tmdb ? `t${r.tmdb}` : `i${r.imdb}`);

function uniqueRefs(refs: Ref[]): Ref[] {
  const seen = new Set<string>();
  return refs.filter((r) => !seen.has(refKey(r)) && (seen.add(refKey(r)), true));
}

export function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const max = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < max; i++) for (const l of lists) if (i < l.length) out.push(l[i]);
  return out;
}

export function shuffleSeed(c: ResolvedCatalog, now = new Date()): string {
  if (c.shuffle === 'daily') return isoDate(now);
  if (c.shuffle === 'weekly') return isoWeek(now);
  return '';
}

/** References of a single (non-merged) source, from `offset`. */
async function listSource(p: LoadedProfile, c: ResolvedCatalog, ctx: Ctx, offset: number, limit: number): Promise<Ref[]> {
  const s = c.source;
  const slice = (all: Ref[]) => all.slice(offset, offset + limit);
  switch (s.kind) {
    case 'tmdb': return listTmdb(s, c.type, ctx, offset, limit);
    case 'tmdb_collections': return slice(await listTmdbCollections(s.ids, ctx));
    case 'trakt': return slice(await listTrakt(s, c.type, ctx));
    case 'mdblist': return slice(await listMdblist(s.listId, c.type));
    case 'anime_airing': return slice(await listAnimeAiring(s.days));
    case 'chart': return slice(await listChart(s.service, s.region, c.type, ctx));
    case 'addon': return slice(await listAddon(s, c.type));
    case 'list': return slice(listItems(s.items, c.type));
    case 'foryou': return slice(ctx.viewer ? forYouRefs(ctx.viewer, { key: `${p.slug}:${c.type}:${c.id}`, type: c.type, because: s.because, hours: c.refreshHours }) : []);
    case 'search': return [];
    case 'merged': return slice(await mergedPool(p, c, ctx));
  }
}

async function mergedPool(p: LoadedProfile, c: ResolvedCatalog, ctx: Ctx, depth = 0): Promise<Ref[]> {
  if (c.source.kind !== 'merged' || depth > 2) return [];
  const members = c.source.members
    .map((m) => p.byKey.get(catalogKey(typeFromId(m) ?? c.type, m)))
    .filter((m): m is ResolvedCatalog => !!m);
  const per = Math.max(10, Math.ceil(POOL / Math.max(1, members.length)) * 2);
  const lists = await Promise.all(
    members.map((m) =>
      (m.source.kind === 'merged' ? mergedPool(p, m, ctx, depth + 1) : pageRefs(p, m, ctx, 0, per)).catch((e) => {
        log.warn(`merged ${c.id}: member ${m.id} failed`, e);
        return [] as Ref[];
      }),
    ),
  );
  const combined = c.source.strategy === 'sequential' ? lists.flat() : interleave(lists);
  return uniqueRefs(combined.map((r) => ({ ...r, type: c.type })));
}

/** References for one page of a catalog, applying merge and shuffle. */
async function pageRefs(p: LoadedProfile, c: ResolvedCatalog, ctx: Ctx, offset: number, limit: number): Promise<Ref[]> {
  if (!c.shuffle) return listSource(p, c, ctx, offset, limit);
  const pool = c.source.kind === 'merged' ? await mergedPool(p, c, ctx) : await listSource(p, c, ctx, 0, Math.max(POOL, offset + limit));
  return seededShuffle(uniqueRefs(pool), `${shuffleSeed(c)}:${c.id}`).slice(offset, offset + limit);
}

/** A row that depends on the viewer: "For you", or a merged row with one among its members. */
export function isPersonal(p: LoadedProfile, c: ResolvedCatalog, depth = 0): boolean {
  if (c.source.kind === 'foryou') return true;
  if (c.source.kind !== 'merged' || depth > 2) return false;
  return c.source.members.some((m) => {
    const r = p.byKey.get(catalogKey(typeFromId(m) ?? c.type, m));
    return !!r && isPersonal(p, r, depth + 1);
  });
}

// ---- Deduplication across home rows ----
// Each home row records the IDs (IMDb and TMDB) of its first titles when its first page is built. A row with `dedupe`
// collects those of the rows above it and drops matching references *before* enrichment: removed titles cost no
// TMDB call, and the source is read only as far as needed to fill the page.

/** IDs shown at the top of a row: [imdb, tmdb] pairs. */
type Shown = Array<[string, number]>;

const shownKey = (p: LoadedProfile, c: ResolvedCatalog) => `shown:${p.slug}:${p.updatedAt}:${c.type}:${c.id}:${shuffleSeed(c)}`;

/** Home rows of the same type placed above `c`, in manifest order. */
function rowsAbove(p: LoadedProfile, c: ResolvedCatalog): ResolvedCatalog[] {
  const i = p.catalogs.indexOf(c);
  // Personal rows differ per viewer: rows below do not skip their titles.
  return p.catalogs.slice(0, Math.max(0, i)).filter((r) => r.home && r.type === c.type && r.source.kind !== 'search' && !isPersonal(p, r));
}

export interface Exclusion { imdb: Set<string>; tmdb: Set<number> }

const isExcluded = (ex: Exclusion, r: { imdb?: string; tmdb?: number }) =>
  (r.tmdb != null && ex.tmdb.has(r.tmdb)) || (r.imdb != null && ex.imdb.has(r.imdb));

function addShown(ex: Exclusion, shown: Shown): void {
  for (const [imdb, tmdb] of shown) {
    ex.imdb.add(imdb);
    if (tmdb) ex.tmdb.add(tmdb);
  }
}

/**
 * Titles at the top of the home rows above `c`. `build`: compute a row whose record is missing (served requests);
 * without it only what is already recorded counts (editor previews must not fetch whole homes).
 */
async function exclusionFor(p: LoadedProfile, c: ResolvedCatalog, build: boolean): Promise<Exclusion> {
  const ex: Exclusion = { imdb: new Set(), tmdb: new Set() };
  for (const r of rowsAbove(p, c)) {
    const rec = cacheGet<Shown>(shownKey(p, r));
    if (rec) {
      addShown(ex, rec.value);
      continue;
    }
    if (!build) continue;
    // Built outside this row's scope: a forced refresh of this row must not refresh the rows above it.
    const metas = await outsideScopes(() => getCatalog(p, r.type, r.id, {})).catch(() => undefined);
    const after = cacheGet<Shown>(shownKey(p, r));
    // Served from a copy made before the row recorded its IDs: the IMDb IDs of the response are enough.
    addShown(ex, after?.value ?? (metas ?? []).slice(0, DEDUPE_DEPTH).map((m): [string, number] => [m.id, 0]));
  }
  return ex;
}

/**
 * One page of references with the excluded titles left out, as if they were not in the source. The source is read
 * from the start (its pages are cached) only as far as the page needs: each round asks for just the missing amount.
 */
async function dedupedRefs(p: LoadedProfile, c: ResolvedCatalog, ctx: Ctx, skip: number, count: number, ex: Exclusion): Promise<Ref[]> {
  const want = skip + count;
  let limit = want;
  for (let round = 0; round < 6; round++) {
    const refs = await pageRefs(p, c, ctx, 0, limit);
    const kept = refs.filter((r) => !isExcluded(ex, r));
    // Enough, or the source has nothing more to give.
    if (kept.length >= want || refs.length < limit) return kept.slice(skip, want);
    limit += want - kept.length;
  }
  return (await pageRefs(p, c, ctx, 0, limit)).filter((r) => !isExcluded(ex, r)).slice(skip, want);
}

/** Titles a row can show: released (if the row asks for it) and with an image for its tile shape. TMDB has no
 *  poster for some announced titles, and clients would draw an empty tile; search results are kept anyway. */
function visible(c: ResolvedCatalog, metas: Enriched[], now = new Date()): Enriched[] {
  return metas.filter((m) => (!c.hideUnreleased || !m.released || new Date(m.released) <= now)
    && (c.source.kind === 'search' || !!m.poster || (c.posterShape === 'landscape' && !!m.background)));
}

function finalize(c: ResolvedCatalog, list: Enriched[]): MetaPreview[] {
  return list.map((m) => {
    const out = stripInternal(m);
    if (c.posterShape === 'landscape' && m.background) return { ...out, poster: m.background, posterShape: 'landscape' as const };
    if (c.posterShape === 'square') return { ...out, posterShape: 'square' as const };
    return out;
  });
}

/** `viewer`: the Nuvio profile reading the addon (personal rows), if its URL has one. */
export async function getCatalog(p: LoadedProfile, type: string, id: string, extra: CatalogExtra, viewer?: string): Promise<MetaPreview[] | undefined> {
  const c = p.byKey.get(catalogKey(type, id));
  if (!c) return undefined;
  const skip = Math.max(0, Number.parseInt(extra.skip ?? '0', 10) || 0);
  const genre = extra.genre && extra.genre.toLowerCase() !== 'none' ? extra.genre : undefined;
  const personal = isPersonal(p, c);
  // Without a viewer a "For you" row has nothing to show (a merged row still shows its other members).
  if (c.source.kind === 'foryou' && !viewer) return [];
  const who = personal && viewer ? viewer : undefined;
  const ctx: Ctx = { language: p.profile.language, region: p.profile.region, genre, ...(who ? { viewer: who } : {}) };

  if (c.source.kind === 'search') {
    const q = extra.search?.trim();
    if (!q) return [];
    const refs = await searchTitles(c.type, q, ctx, c.source.anime ? 'anime' : c.source.noAnime ? 'no_anime' : 'all');
    return finalize(c, visible(c, await enrich(refs.slice(skip, skip + config.pageSize), ctx.language)));
  }

  const v = who ? `:v=${who}` : '';
  const base = `${p.slug}:${p.updatedAt}:${type}:${id}:${genre ?? ''}:${skip}${v}`;
  // Personal rows follow the viewer's daily picks at once (row names in its manifest change with them).
  const key = `cat:${base}:${shuffleSeed(c)}${who ? `:${forYouResult(who)?.at ?? 0}` : ''}`;
  const lastGood = `lg:${p.slug}:${type}:${id}:${genre ?? ''}:${skip}${v}`;
  try {
    return await cached<MetaPreview[]>(key, { ttl: config.catalogTtl, swr: 4, reject: (v) => v.length === 0 && skip === 0 }, async () => {
      // Outcome recorded here: a failed refresh may still be answered with the stored copy, without an error.
      // Personal rows: one outcome per viewer, not recorded per row (yet).
      const track = !genre && skip === 0 && !personal;
      try {
        const ex = c.dedupe && c.home && !genre ? await exclusionFor(p, c, true) : undefined;
        const { value: refs, stale } = await trackStale(() =>
          ex ? dedupedRefs(p, c, ctx, skip, config.pageSize, ex) : pageRefs(p, c, ctx, skip, config.pageSize));
        let list = visible(c, await enrich(refs, ctx.language));
        // References that knew only one of the two IDs: the enriched title knows both.
        if (ex) list = list.filter((m) => !isExcluded(ex, { imdb: m.id, tmdb: m.tmdbId }));
        if (c.home && !genre && skip === 0 && list.length && !personal) {
          cacheSet(shownKey(p, c), list.slice(0, DEDUPE_DEPTH).map((m): [string, number] => [m.id, m.tmdbId]));
        }
        const metas = finalize(c, list);
        if (metas.length) cacheSet(lastGood, metas);
        // Built, but from a source's old answer: the row works, its data could not be refreshed.
        if (track) recordCatalog(p.slug, type, id, !metas.length ? new Error('empty') : stale.length ? new StaleData(stale[0]!) : undefined);
        return metas;
      } catch (e) {
        if (track) recordCatalog(p.slug, type, id, e);
        throw e;
      }
    });
  } catch (e) {
    const lg = cacheGet<MetaPreview[]>(lastGood);
    if (lg) {
      log.warn(`catalog ${type}/${id}: serving last good response (${Math.round(lg.age / 3600)}h old)`, e instanceof RejectedValue ? 'empty' : e);
      return lg.value;
    }
    if (!(e instanceof RejectedValue)) log.error(`catalog ${type}/${id} failed`, e);
    return [];
  }
}

/**
 * First page of a catalog that may not be saved yet (editor preview). Nothing is stored at catalog level, so drafts
 * never become a "last good" response; the source HTTP responses are still cached as usual.
 */
export async function previewCatalog(p: LoadedProfile, type: string, id: string, limit: number, viewer?: string): Promise<MetaPreview[] | undefined> {
  const c = p.byKey.get(catalogKey(type, id));
  if (!c || c.source.kind === 'search') return undefined;
  const ctx: Ctx = { language: p.profile.language, region: p.profile.region, ...(viewer && isPersonal(p, c) ? { viewer } : {}) };
  if (!c.dedupe || !c.home) return finalize(c, visible(c, await enrich(await pageRefs(p, c, ctx, 0, limit), ctx.language)));
  // Rows above as they are served now (recorded IDs only).
  const ex = await exclusionFor(p, c, false);
  const refs = await dedupedRefs(p, c, ctx, 0, limit, ex);
  return finalize(c, visible(c, await enrich(refs, ctx.language)).filter((m) => !isExcluded(ex, { imdb: m.id, tmdb: m.tmdbId })));
}
