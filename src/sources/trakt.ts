// Trakt lists (most watched, trending, popular…). Needs the user's own TRAKT_CLIENT_ID.
import { getKey } from '../secrets.ts';
import { fetchJsonCached } from '../http.ts';
import type { Ctx, Kind, Ref } from '../types.ts';

interface TraktIds { tmdb?: number; imdb?: string }
type TraktItem = { movie?: { ids: TraktIds }; show?: { ids: TraktIds }; ids?: TraktIds };

/** "Science Fiction" → "science-fiction", "Action & Adventure" → "action". */
function genreSlug(genre: string): string {
  return genre.toLowerCase().split('&')[0].trim().replace(/\s+/g, '-');
}

/** Filters of Trakt's list endpoints: genres and languages (any of, comma-separated), years and ratings (ranges). */
export async function listTrakt(def: { path: string; params?: Record<string, string | number>; maxItems?: number }, type: Kind, ctx: Ctx): Promise<Ref[]> {
  const clientId = getKey('trakt');
  if (!clientId) throw new Error('Trakt: TRAKT_CLIENT_ID missing');
  const url = new URL('https://api.trakt.tv' + def.path);
  url.searchParams.set('limit', String(def.maxItems ?? 100));
  for (const [k, v] of Object.entries(def.params ?? {})) if (String(v).trim()) url.searchParams.set(k, String(v).trim());
  if (ctx.genre && ctx.genre.toLowerCase() !== 'none') url.searchParams.set('genres', genreSlug(ctx.genre));
  const items = await fetchJsonCached<TraktItem[]>(`trakt:${url.pathname}${url.search}`, 12 * 3600, url.toString(), {
    headers: { 'Content-Type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': clientId },
    label: `Trakt ${def.path}`,
  });
  const refs: Ref[] = [];
  for (const it of items) {
    const ids = it.movie?.ids ?? it.show?.ids ?? it.ids;
    if (ids && (ids.tmdb || ids.imdb)) refs.push({ type, tmdb: ids.tmdb, imdb: ids.imdb });
  }
  return refs;
}
