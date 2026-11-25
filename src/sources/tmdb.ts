// TMDB client and list source. Data from TMDB: attribution required in any user interface.
import { fetchJson, fetchJsonCached } from '../http.ts';
import type { Ctx, Kind, Ref, TmdbParams } from '../types.ts';
import { expandDate } from '../util/dates.ts';
import { genreIdByName } from '../catalogs/genres.ts';
import { Limiter } from '../util/async.ts';
import { tmdbAuth } from '../secrets.ts';

// TMDB allows about 50 requests per second per IP: stay well below.
const limiter = new Limiter(12, 30);

const BASE = 'https://api.themoviedb.org/3';
export const IMG = 'https://image.tmdb.org/t/p';
const PAGE = 20;
const MAX_PAGE = 500;

export function tmdbType(type: Kind): 'movie' | 'tv' {
  return type === 'movie' ? 'movie' : 'tv';
}

function buildUrl(path: string, params: TmdbParams): string {
  const u = new URL(BASE + path);
  const entries = Object.entries(params).filter(([, v]) => v !== '' && v !== undefined && v !== null);
  entries.sort(([a], [b]) => a.localeCompare(b));
  for (const [k, v] of entries) u.searchParams.set(k, String(v));
  return u.toString();
}

function request(path: string, params: TmdbParams): { url: string; headers: Record<string, string> } {
  const auth = tmdbAuth();
  if (auth.bearer) return { url: buildUrl(path, params), headers: { Authorization: `Bearer ${auth.bearer}` } };
  return { url: buildUrl(path, { ...params, api_key: auth.apiKey ?? '' }), headers: {} };
}

/** GET a TMDB endpoint through the cache (stale response on failure). */
export function tmdbGet<T>(path: string, params: TmdbParams = {}, ttl = 6 * 3600): Promise<T> {
  const key = `tmdb:${buildUrl(path, params).slice(BASE.length)}`;
  const { url, headers } = request(path, params);
  return fetchJsonCached<T>(key, ttl, url, { headers, label: `TMDB ${path}`, limiter });
}

/** GET a TMDB endpoint without caching the raw response (for large responses cached in a reduced form). */
export function tmdbFetch<T>(path: string, params: TmdbParams = {}): Promise<T> {
  const { url, headers } = request(path, params);
  return fetchJson<T>(url, { headers, label: `TMDB ${path}`, limiter });
}

interface TmdbResult { id: number; media_type?: string; genre_ids?: number[]; original_language?: string }
interface TmdbPage { page: number; total_pages: number; results: TmdbResult[] }

/** Expand "$today…" and "$region" placeholders and add defaults. */
export function resolveParams(path: string, params: TmdbParams | undefined, ctx: Ctx): TmdbParams {
  const out: TmdbParams = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    out[k] = typeof v === 'string' ? expandDate(v).replace(/\$region/g, ctx.region) : v;
  }
  if (path.startsWith('/discover/')) {
    out.include_adult ??= false;
    if (out.with_watch_providers && !out.watch_region) out.watch_region = ctx.region;
  }
  if (/^\/(movie|tv)\/(popular|now_playing|upcoming|top_rated|airing_today|on_the_air)$/.test(path)) out.region ??= ctx.region;
  out.language ??= ctx.language;
  return out;
}

/** Apply the optional `genre` extra: discover gets with_genres, other lists become a popular discover. */
export function applyGenre(type: Kind, path: string, params: TmdbParams, genre?: string): { path: string; params: TmdbParams } {
  const gid = genre ? genreIdByName(type, genre) : undefined;
  if (!gid) return { path, params };
  if (!path.startsWith('/discover/')) {
    path = `/discover/${tmdbType(type)}`;
    params = { language: params.language, sort_by: 'popularity.desc', include_adult: false };
  }
  const prev = params.with_genres ? String(params.with_genres) : '';
  return { path, params: { ...params, with_genres: prev ? `${prev},${gid}` : String(gid) } };
}

export async function listTmdb(
  def: { path: string; params?: TmdbParams; maxItems?: number },
  type: Kind,
  ctx: Ctx,
  offset: number,
  limit: number,
): Promise<Ref[]> {
  const base = resolveParams(def.path, def.params, ctx);
  const { path, params } = applyGenre(type, def.path, base, ctx.genre);
  const max = Math.min(def.maxItems ?? MAX_PAGE * PAGE, MAX_PAGE * PAGE);
  const end = Math.min(offset + limit, max);
  if (end <= offset) return [];
  const firstPage = Math.floor(offset / PAGE) + 1;
  const lastPage = Math.ceil(end / PAGE);
  const ttl = path.includes('/trending/') ? 3 * 3600 : 6 * 3600;

  const first = await tmdbGet<TmdbPage>(path, { ...params, page: firstPage }, ttl);
  const pages = [first];
  const until = Math.min(lastPage, first.total_pages || 1);
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, until - firstPage) }, (_, i) => tmdbGet<TmdbPage>(path, { ...params, page: firstPage + i + 1 }, ttl)),
  );
  pages.push(...rest);

  const refs: Ref[] = [];
  for (const p of pages) {
    for (const r of p.results ?? []) {
      if (r.media_type && r.media_type !== tmdbType(type)) continue;
      refs.push({ type, tmdb: r.id });
    }
  }
  const skip = offset - (firstPage - 1) * PAGE;
  return refs.slice(skip, skip + (end - offset));
}

interface TmdbCollection { parts: Array<{ id: number; release_date?: string }> }

export async function listTmdbCollections(ids: number[], ctx: Ctx): Promise<Ref[]> {
  const cols = await Promise.all(ids.map((id) => tmdbGet<TmdbCollection>(`/collection/${id}`, { language: ctx.language }, 7 * 86400)));
  const parts = cols.flatMap((c) => c.parts ?? []).filter((p) => p.release_date);
  parts.sort((a, b) => (a.release_date! < b.release_date! ? -1 : 1));
  return parts.map((p) => ({ type: 'movie' as const, tmdb: p.id }));
}

export async function searchTmdb(type: Kind, query: string, ctx: Ctx, anime: boolean): Promise<Ref[]> {
  const res = await tmdbGet<TmdbPage>(
    `/search/${tmdbType(type)}`,
    { query, language: ctx.language, include_adult: false },
    3600,
  );
  return res.results
    .filter((r) => !anime || (r.genre_ids?.includes(16) && r.original_language === 'ja'))
    .map((r) => ({ type, tmdb: r.id }));
}
