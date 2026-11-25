// Catalog requests: source → references → (merge, shuffle) → enrichment → filters.
// Every response is cached; if a refresh fails or comes back empty, the last good response is served.
import { cacheGet, cacheSet, cached, RejectedValue, trackStale } from '../cache.ts';
import { config } from '../config.ts';
import { enrich, stripInternal, type Enriched } from '../enrich.ts';
import { log } from '../log.ts';
import { recordCatalog, StaleData } from '../status.ts';
import { catalogKey, typeFromId, type ResolvedCatalog } from '../profile/resolve.ts';
import type { LoadedProfile } from '../profile/store.ts';
import { listAnimeAiring } from '../sources/anime.ts';
import { listChart } from '../sources/chart.ts';
import { listMdblist } from '../sources/mdblist.ts';
import { listTmdb, listTmdbCollections, searchTmdb } from '../sources/tmdb.ts';
import { listTrakt } from '../sources/trakt.ts';
import type { Ctx, MetaPreview, Ref } from '../types.ts';
import { isoDate, isoWeek } from '../util/dates.ts';
import { seededShuffle } from '../util/random.ts';

/** How many titles a shuffled or merged catalog draws from. */
const POOL = 100;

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

function finalize(c: ResolvedCatalog, metas: Enriched[], now = new Date()): MetaPreview[] {
  let list = metas;
  if (c.hideUnreleased) list = list.filter((m) => !m.released || new Date(m.released) <= now);
  return list.map((m) => {
    const out = stripInternal(m);
    if (c.posterShape === 'landscape' && m.background) return { ...out, poster: m.background, posterShape: 'landscape' as const };
    if (c.posterShape === 'square') return { ...out, posterShape: 'square' as const };
    return out;
  });
}

export async function getCatalog(p: LoadedProfile, type: string, id: string, extra: CatalogExtra): Promise<MetaPreview[] | undefined> {
  const c = p.byKey.get(catalogKey(type, id));
  if (!c) return undefined;
  const skip = Math.max(0, Number.parseInt(extra.skip ?? '0', 10) || 0);
  const genre = extra.genre && extra.genre.toLowerCase() !== 'none' ? extra.genre : undefined;
  const ctx: Ctx = { language: p.profile.language, region: p.profile.region, genre };

  if (c.source.kind === 'search') {
    const q = extra.search?.trim();
    if (!q) return [];
    const refs = await searchTmdb(c.type, q, ctx, !!c.source.anime);
    return finalize(c, await enrich(refs.slice(skip, skip + config.pageSize), ctx.language));
  }

  const base = `${p.slug}:${p.updatedAt}:${type}:${id}:${genre ?? ''}:${skip}`;
  const key = `cat:${base}:${shuffleSeed(c)}`;
  const lastGood = `lg:${p.slug}:${type}:${id}:${genre ?? ''}:${skip}`;
  try {
    return await cached<MetaPreview[]>(key, { ttl: config.catalogTtl, swr: 4, reject: (v) => v.length === 0 && skip === 0 }, async () => {
      // Outcome recorded here: a failed refresh may still be answered with the stored copy, without an error.
      const track = !genre && skip === 0;
      try {
        const { value: refs, stale } = await trackStale(() => pageRefs(p, c, ctx, skip, config.pageSize));
        const metas = finalize(c, await enrich(refs, ctx.language));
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
export async function previewCatalog(p: LoadedProfile, type: string, id: string, limit: number): Promise<MetaPreview[] | undefined> {
  const c = p.byKey.get(catalogKey(type, id));
  if (!c || c.source.kind === 'search') return undefined;
  const ctx: Ctx = { language: p.profile.language, region: p.profile.region };
  return finalize(c, await enrich(await pageRefs(p, c, ctx, 0, limit), ctx.language));
}
