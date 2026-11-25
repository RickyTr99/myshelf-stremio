// "Top 10" of a streaming service. Real per-country charts have no free source whose terms allow automated use
// (FlixPatrol sells an API, Netflix's and JustWatch's terms forbid it), so the chart is approximated with TMDB:
// the titles trending on TMDB this week that the service offers by subscription in the region, in trending order;
// when they are fewer than 10, the service's most popular recent titles fill the rest.
import { cached } from '../cache.ts';
import { SERVICES } from '../catalogs/services.ts';
import type { Ctx, Kind, Ref } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { listTmdb, tmdbGet, tmdbType } from './tmdb.ts';

const SIZE = 10;
/** Trending pages (20 titles each) looked through, at most. */
const TRENDING_PAGES = 10;

interface Providers { results?: Record<string, { flatrate?: { provider_id: number }[] }> }
interface Page { total_pages?: number; results?: { id: number }[] }

/** TMDB's watch providers of a title (from JustWatch, shown under TMDB's terms), cached a day. */
async function onService(type: Kind, id: number, providers: Set<number>, region: string): Promise<boolean> {
  const r = await tmdbGet<Providers>(`/${tmdbType(type)}/${id}/watch/providers`, {}, 24 * 3600);
  return (r.results?.[region]?.flatrate ?? []).some((p) => providers.has(p.provider_id));
}

async function trendingOn(providers: Set<number>, region: string, type: Kind): Promise<Ref[]> {
  const out: Ref[] = [];
  for (let page = 1; page <= TRENDING_PAGES && out.length < SIZE; page++) {
    const p = await tmdbGet<Page>(`/trending/${tmdbType(type)}/week`, { page }, 3 * 3600);
    const results = p.results ?? [];
    const hits = await mapLimit(results, 6, (r) => onService(type, r.id, providers, region).catch(() => false));
    results.forEach((r, i) => {
      if (hits[i] && !out.some((x) => x.tmdb === r.id)) out.push({ type, tmdb: r.id });
    });
    if (page >= (p.total_pages ?? 1)) break;
  }
  return out.slice(0, SIZE);
}

/** Most popular recent titles on the service in the region (series first aired in the last three years). */
function popularOn(provider: number | string, region: string, type: Kind, ctx: Ctx): Promise<Ref[]> {
  return listTmdb(
    {
      path: `/discover/${tmdbType(type)}`,
      params: {
        sort_by: 'popularity.desc',
        with_watch_providers: provider,
        watch_region: region,
        with_watch_monetization_types: 'flatrate',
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
  return cached<Ref[]>(`src:charts:${service}:${r}:${type}`, { ttl: 6 * 3600, reject: (v) => v.length === 0 }, async () => {
    if (!s) throw new Error(`unknown service ${service}`);
    const providers = new Set(String(s.provider).split('|').map(Number));
    const top = await trendingOn(providers, r, type);
    if (top.length < SIZE) {
      for (const x of await popularOn(s.provider, r, type, ctx)) {
        if (top.length >= SIZE) break;
        if (!top.some((t) => t.tmdb === x.tmdb)) top.push(x);
      }
    }
    return top;
  });
}
