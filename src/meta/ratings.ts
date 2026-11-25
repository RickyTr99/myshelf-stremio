// IMDb rating from MDBList (the user's own key). Optional: without a key, or when MDBList fails or the daily quota
// (1000 requests on the free plan) is used up, the details page keeps TMDB's rating. Cached for a week, no retries.
import { cached } from '../cache.ts';
import { USER_AGENT } from '../http.ts';
import { recordRequest } from '../status.ts';
import { getKey } from '../secrets.ts';
import type { Kind } from '../types.ts';

interface MdbItem { ratings?: Array<{ source: string; value: number | null; votes?: number | null }> }

export async function imdbRating(type: Kind, tmdbId: number): Promise<string | undefined> {
  const key = getKey('mdblist');
  if (!key) return undefined;
  try {
    const r = await cached<{ imdb: number | null }>(`rating:${type}:${tmdbId}`, { ttl: 7 * 86400 }, async () => {
      const url = `https://api.mdblist.com/tmdb/${type === 'movie' ? 'movie' : 'show'}/${tmdbId}?apikey=${encodeURIComponent(key)}`;
      const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(5000) }).catch((e: Error) => {
        recordRequest(url, false, e.message);
        throw e;
      });
      recordRequest(url, res.ok || res.status === 404, res.ok ? undefined : `HTTP ${res.status}`, res.headers);
      if (res.status === 404) return { imdb: null };
      if (!res.ok) throw new Error(`MDBList: HTTP ${res.status}`);
      const d = (await res.json()) as MdbItem;
      const imdb = d.ratings?.find((x) => x.source === 'imdb');
      return { imdb: imdb?.value && imdb.votes ? imdb.value : null };
    });
    return r.imdb ? r.imdb.toFixed(1) : undefined;
  } catch {
    return undefined;
  }
}
