// meta resource: resolve the requested ID to a TMDB title, build its details page, cache it.
// IDs: tt… (IMDb), tmdb:<id>; anime: kitsu:<id>, mal:<id>, anilist:<id> (also left in clients' history by other addons).
// An unknown or unresolvable ID returns undefined: the client then asks its next metadata addon.
import { animeById } from '../anime/mapping.ts';
import { cached } from '../cache.ts';
import { findTmdbId } from '../enrich.ts';
import { keys } from '../secrets.ts';
import type { Kind } from '../types.ts';
import { buildMovie, buildSeries, type FullMeta } from './build.ts';

/** Bump when the shape of the built meta changes, so cached copies are rebuilt. */
const VERSION = 2;

interface Target { kind: Kind; tmdb: number }

async function resolve(type: Kind, id: string): Promise<Target | undefined> {
  let m = /^(tt\d+)$/.exec(id);
  if (m) {
    const tmdb = await findTmdbId(type, m[1]);
    return tmdb ? { kind: type, tmdb } : undefined;
  }
  m = /^tmdb:(\d+)$/.exec(id);
  if (m) return { kind: type, tmdb: Number(m[1]) };
  m = /^(kitsu|mal|anilist):(\d+)$/.exec(id);
  if (m) {
    const e = animeById(m[1] as 'kitsu' | 'mal' | 'anilist', Number(m[2]));
    if (!e) return undefined;
    if (e.tmdbTv && e.tmdbSeason !== 0 && e.type !== 'MOVIE') return { kind: 'series', tmdb: e.tmdbTv };
    if (e.tmdbMovie) return { kind: 'movie', tmdb: e.tmdbMovie };
    if (e.imdb) {
      const kind: Kind = e.type === 'MOVIE' ? 'movie' : 'series';
      const tmdb = await findTmdbId(kind, e.imdb);
      return tmdb ? { kind, tmdb } : undefined;
    }
  }
  return undefined;
}

export interface MetaContext { language: string; region: string }

export async function getMeta(type: string, id: string, ctx: MetaContext): Promise<FullMeta | undefined> {
  if ((type !== 'movie' && type !== 'series') || !keys.tmdb()) return undefined;
  const target = await resolve(type, id);
  if (!target) return undefined;
  const key = `fullmeta:${VERSION}:${target.kind}:${target.tmdb}:${ctx.language}:${ctx.region}`;
  const meta = await cached<FullMeta>(key, { ttl: target.kind === 'movie' ? 3 * 86400 : 12 * 3600, swr: 4 }, () =>
    target.kind === 'movie' ? buildMovie(target.tmdb, ctx.language, ctx.region) : buildSeries(target.tmdb, ctx.language, ctx.region),
  );
  // The client matches the answer to its request: keep the ID (and type) it asked for.
  return { ...meta, id, type };
}
