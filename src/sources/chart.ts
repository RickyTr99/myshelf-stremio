// Top 10 of a streaming service.
// FlixPatrol has no public API: when enabled (CHARTS_FLIXPATROL=true) its pages are read, which can break at any
// time. Otherwise, or when that fails, the most popular titles on the service in the region come from TMDB.
import { cached } from '../cache.ts';
import { FLIXPATROL_COUNTRY, SERVICES } from '../catalogs/services.ts';
import { log } from '../log.ts';
import type { Ctx, Kind, Ref } from '../types.ts';
import { listTmdb, searchTmdb, tmdbType } from './tmdb.ts';

const useFlixPatrol = process.env.CHARTS_FLIXPATROL === 'true';

/** Extract the titles of the "TOP 10 Movies"/"TOP 10 TV Shows" tables from a FlixPatrol page. */
export function parseFlixPatrol(html: string, type: Kind): string[] {
  const heading = type === 'movie' ? /TOP 10 Movies/i : /TOP 10 TV Shows/i;
  const start = html.search(heading);
  if (start < 0) return [];
  const section = html.slice(start, start + 40000);
  const titles: string[] = [];
  for (const m of section.matchAll(/<a[^>]+href="\/title\/[^"]+"[^>]*>([^<]+)<\/a>/g)) {
    const t = m[1].trim().replace(/&amp;/g, '&').replace(/&#0?39;/g, "'");
    if (t && !titles.includes(t)) titles.push(t);
    if (titles.length === 10) break;
  }
  return titles;
}

async function fromFlixPatrol(service: string, region: string, type: Kind, ctx: Ctx): Promise<Ref[]> {
  const svc = SERVICES[service]?.flixpatrol;
  const country = FLIXPATROL_COUNTRY[region];
  if (!svc || !country) throw new Error(`FlixPatrol: no slug for ${service}/${region}`);
  const res = await fetch(`https://flixpatrol.com/top10/${svc}/${country}/`, {
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)', Accept: 'text/html' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`FlixPatrol: HTTP ${res.status}`);
  const titles = parseFlixPatrol(await res.text(), type);
  if (titles.length === 0) throw new Error('FlixPatrol: no titles found');
  const refs: Ref[] = [];
  for (const t of titles) {
    const hit = (await searchTmdb(type, t, { ...ctx, language: 'en-US' }, false))[0];
    if (hit) refs.push(hit);
  }
  return refs;
}

function fromTmdb(service: string, region: string, type: Kind, ctx: Ctx): Promise<Ref[]> {
  const s = SERVICES[service];
  if (!s) throw new Error(`unknown service ${service}`);
  return listTmdb(
    {
      path: `/discover/${tmdbType(type)}`,
      params: {
        sort_by: 'popularity.desc',
        with_watch_providers: s.provider,
        watch_region: s.region ?? region,
        with_watch_monetization_types: 'flatrate',
        // Approximates "what is being watched now": recent films, series with an episode in the last months.
        ...(type === 'movie' ? { 'primary_release_date.gte': '$today-1y' } : { 'air_date.gte': '$today-3m' }),
      },
      maxItems: 10,
    },
    type,
    { ...ctx, genre: undefined },
    0,
    10,
  );
}

export function listChart(service: string, region: string | undefined, type: Kind, ctx: Ctx): Promise<Ref[]> {
  const r = region ?? ctx.region;
  return cached<Ref[]>(`src:chart:${service}:${r}:${type}`, { ttl: 6 * 3600, reject: (v) => v.length === 0 }, async () => {
    if (useFlixPatrol) {
      try {
        return await fromFlixPatrol(service, r, type, ctx);
      } catch (e) {
        log.warn(`chart ${service}/${r}: FlixPatrol unavailable, using TMDB`, e);
      }
    }
    return fromTmdb(service, r, type, ctx);
  });
}
