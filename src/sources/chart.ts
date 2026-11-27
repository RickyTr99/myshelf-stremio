// "Top 10" of a streaming service. Real per-country charts have no free source whose terms allow automated use
// (FlixPatrol sells an API, Netflix's and JustWatch's terms forbid it), so the chart is approximated with TMDB:
// the titles trending on TMDB this week that the service offers by subscription in the region, in trending order;
// when they are fewer than 10, the service's most popular recent titles fill the rest.
// TMDB's trending list is global and full of Japanese anime and long-running kids or talk shows that a service
// carries but that rarely make a country's chart: they are skipped, except on anime services.
import { cached } from '../cache.ts';
import { SERVICES } from '../catalogs/services.ts';
import type { Ctx, Kind, Ref } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { listTmdb, tmdbFetch, tmdbGet, tmdbType } from './tmdb.ts';

const SIZE = 10;
/** Trending pages (20 titles each) looked through, at most. */
const TRENDING_PAGES = 10;

interface Providers { results?: Record<string, { flatrate?: { provider_id: number }[] }> }
interface Item { id: number; genre_ids?: number[]; original_language?: string; origin_country?: string[] }
interface Page { total_pages?: number; results?: Item[] }

const ANIMATION = 16;
/** TV genres that hardly ever chart: Kids, News, Talk. */
const NO_CHART_TV = [10762, 10763, 10767];
/** Services whose charts are made of anime. */
const ANIME_SERVICES = new Set(['crunchyroll']);

/** Whether a trending title is a plausible entry of the service's chart. */
export function chartable(item: Item, type: Kind, anime: boolean): boolean {
  const g = item.genre_ids ?? [];
  if (anime) return true;
  if (g.includes(ANIMATION) && (item.original_language === 'ja' || item.origin_country?.includes('JP'))) return false;
  return type === 'movie' || !g.some((x) => NO_CHART_TV.includes(x));
}

/** TMDB's subscription providers of a title in the region (from JustWatch, shown under TMDB's terms), cached a
 *  day. TMDB answers for every country at once (~20 KB): only the region's IDs are stored. */
async function onService(type: Kind, id: number, providers: Set<number>, region: string): Promise<boolean> {
  const ids = await cached<number[]>(`prov:${type}:${id}:${region}`, { ttl: 24 * 3600 }, async () => {
    const r = await tmdbFetch<Providers>(`/${tmdbType(type)}/${id}/watch/providers`);
    return (r.results?.[region]?.flatrate ?? []).map((p) => p.provider_id);
  });
  return ids.some((p) => providers.has(p));
}

async function trendingOn(providers: Set<number>, region: string, type: Kind, anime: boolean): Promise<Ref[]> {
  const out: Ref[] = [];
  for (let page = 1; page <= TRENDING_PAGES && out.length < SIZE; page++) {
    const p = await tmdbGet<Page>(`/trending/${tmdbType(type)}/week`, { page }, 3 * 3600);
    const results = (p.results ?? []).filter((r) => chartable(r, type, anime));
    const hits = await mapLimit(results, 6, (r) => onService(type, r.id, providers, region).catch(() => false));
    results.forEach((r, i) => {
      if (hits[i] && !out.some((x) => x.tmdb === r.id)) out.push({ type, tmdb: r.id });
    });
    if (page >= (p.total_pages ?? 1)) break;
  }
  return out.slice(0, SIZE);
}

/** Most popular recent titles on the service in the region (series first aired in the last three years). */
function popularOn(provider: number | string, region: string, type: Kind, anime: boolean, ctx: Ctx): Promise<Ref[]> {
  return listTmdb(
    {
      path: `/discover/${tmdbType(type)}`,
      params: {
        sort_by: 'popularity.desc',
        with_watch_providers: provider,
        watch_region: region,
        with_watch_monetization_types: 'flatrate',
        ...(anime || type === 'movie' ? {} : { without_genres: NO_CHART_TV.join('|') }),
        ...(type === 'movie' ? { 'primary_release_date.gte': '$today-1y' } : { 'first_air_date.gte': '$today-3y', 'air_date.gte': '$today-3m' }),
      },
      maxItems: SIZE * 2,
    },
    type,
    { ...ctx, genre: undefined },
    0,
    SIZE * 2,
  );
}

export function listChart(service: string, region: string | undefined, type: Kind, ctx: Ctx): Promise<Ref[]> {
  const s = SERVICES[service];
  const r = s?.region ?? region ?? ctx.region;
  return cached<Ref[]>(`src:charts2:${service}:${r}:${type}`, { ttl: 6 * 3600, reject: (v) => v.length === 0 }, async () => {
    if (!s) throw new Error(`unknown service ${service}`);
    const providers = new Set(String(s.provider).split('|').map(Number));
    const anime = ANIME_SERVICES.has(service);
    const top = await trendingOn(providers, r, type, anime);
    if (top.length < SIZE) {
      for (const x of await popularOn(s.provider, r, type, anime, ctx)) {
        if (top.length >= SIZE) break;
        if (!top.some((t) => t.tmdb === x.tmdb)) top.push(x);
      }
    }
    return top;
  });
}
