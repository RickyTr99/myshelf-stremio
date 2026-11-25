// Turn source references into Stremio meta previews using TMDB (localized title, poster, logo…).
// Every lookup is cached; when TMDB is down the last known preview is used.
import { cached } from './cache.ts';
import { HttpError } from './http.ts';
import { log } from './log.ts';
import { IMG, tmdbFetch, tmdbGet, tmdbType } from './sources/tmdb.ts';
import type { Kind, MetaPreview, Ref } from './types.ts';
import { mapLimit } from './util/async.ts';

export interface Details {
  id: number;
  imdb_id?: string | null;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  original_language?: string;
  overview?: string;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string;
  first_air_date?: string;
  last_air_date?: string;
  status?: string;
  runtime?: number;
  episode_run_time?: number[];
  vote_average?: number;
  vote_count?: number;
  genres?: Array<{ id: number; name: string }>;
  external_ids?: { imdb_id?: string | null; tvdb_id?: number | null };
  images?: { logos?: Array<{ file_path: string; iso_639_1: string | null; vote_average: number }> };
}

/** Stored preview plus the fields needed for filtering. */
export interface Enriched extends MetaPreview {
  tmdbId: number;
  genreIds: number[];
}

type Stored = Enriched | { missing: true };

export function pickLogo(d: Details, lang2: string): string | undefined {
  const logos = d.images?.logos ?? [];
  const best = (iso: string | null) => logos.filter((l) => l.iso_639_1 === iso).sort((a, b) => b.vote_average - a.vote_average)[0];
  const l = best(lang2) ?? best('en') ?? logos[0];
  return l ? `${IMG}/w500${l.file_path}` : undefined;
}

export function releaseInfo(type: Kind, d: Details): string | undefined {
  if (type === 'movie') return d.release_date?.slice(0, 4) || undefined;
  const from = d.first_air_date?.slice(0, 4);
  if (!from) return undefined;
  const ended = d.status === 'Ended' || d.status === 'Canceled';
  const to = ended ? d.last_air_date?.slice(0, 4) : '';
  return ended && to === from ? from : `${from}-${to ?? ''}`;
}

export function toPreview(type: Kind, d: Details, lang2: string): Enriched | undefined {
  const imdb = d.external_ids?.imdb_id || d.imdb_id;
  if (!imdb) return undefined;
  const date = type === 'movie' ? d.release_date : d.first_air_date;
  const runtime = type === 'movie' ? d.runtime : d.episode_run_time?.[0];
  return {
    id: imdb,
    type,
    name: (type === 'movie' ? d.title : d.name) ?? '',
    poster: d.poster_path ? `${IMG}/w500${d.poster_path}` : undefined,
    background: d.backdrop_path ? `${IMG}/w1280${d.backdrop_path}` : undefined,
    logo: pickLogo(d, lang2),
    description: d.overview || undefined,
    releaseInfo: releaseInfo(type, d),
    released: date ? `${date}T00:00:00.000Z` : undefined,
    genres: d.genres?.map((g) => g.name),
    imdbRating: d.vote_count && d.vote_average ? d.vote_average.toFixed(1) : undefined,
    runtime: runtime ? `${runtime} min` : undefined,
    tmdbId: d.id,
    genreIds: d.genres?.map((g) => g.id) ?? [],
  };
}

async function fetchPreview(type: Kind, tmdbId: number, language: string): Promise<Stored> {
  const path = `/${tmdbType(type)}/${tmdbId}`;
  const lang2 = language.slice(0, 2);
  try {
    // Raw details are not cached (large): the reduced preview is, under meta:…
    const d = await tmdbFetch<Details>(path, {
      language,
      append_to_response: 'external_ids,images',
      include_image_language: `${lang2},en,null`,
    });
    // No translation: TMDB returns the original title (often in another script). Use English instead.
    const untranslatedTitle = d.original_language !== lang2 && d.original_language !== 'en'
      && (type === 'movie' ? d.title === d.original_title : d.name === d.original_name);
    if ((!d.overview || untranslatedTitle) && lang2 !== 'en') {
      const en = await tmdbFetch<Details>(path, { language: 'en-US' }).catch(() => undefined);
      if (!d.overview && en?.overview) d.overview = en.overview;
      if (untranslatedTitle && en) {
        if (type === 'movie' && en.title) d.title = en.title;
        if (type === 'series' && en.name) d.name = en.name;
      }
    }
    return toPreview(type, d, lang2) ?? { missing: true };
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) return { missing: true };
    throw e;
  }
}

/** imdb → tmdb ID for the given type. */
export function findTmdbId(type: Kind, imdb: string): Promise<number | undefined> {
  return cached<{ id?: number }>(`find:${type}:${imdb}`, { ttl: 30 * 86400 }, async () => {
    const r = await tmdbGet<{ movie_results: Array<{ id: number }>; tv_results: Array<{ id: number }> }>(
      `/find/${imdb}`, { external_source: 'imdb_id' }, 30 * 86400,
    );
    return { id: (type === 'movie' ? r.movie_results : r.tv_results)[0]?.id };
  }).then((r) => r.id);
}

export async function enrichOne(ref: Ref, language: string): Promise<Enriched | undefined> {
  const tmdbId = ref.tmdb ?? (ref.imdb ? await findTmdbId(ref.type, ref.imdb) : undefined);
  if (!tmdbId) return undefined;
  const v = await cached<Stored>(`meta:${ref.type}:${tmdbId}:${language}`, { ttl: 3 * 86400 }, () => fetchPreview(ref.type, tmdbId, language));
  if ('missing' in v) return undefined;
  // Sources that know the IMDb ID (Trakt, MDBList) are more reliable than TMDB's external IDs.
  return ref.imdb && ref.imdb !== v.id ? { ...v, id: ref.imdb } : v;
}

/** Enrich in order, dropping titles that cannot be resolved and duplicates. */
export async function enrich(refs: Ref[], language: string): Promise<Enriched[]> {
  const out = await mapLimit(refs, 8, (r) =>
    enrichOne(r, language).catch((e) => {
      log.warn(`enrich failed for ${r.type} tmdb:${r.tmdb ?? '-'} ${r.imdb ?? ''}`, e);
      return undefined;
    }),
  );
  const seen = new Set<string>();
  return out.filter((m): m is Enriched => {
    if (!m || seen.has(m.id)) return false;
    seen.add(m.id);
    return true;
  });
}

export function stripInternal(m: Enriched): MetaPreview {
  const { tmdbId: _t, genreIds: _g, ...rest } = m;
  for (const k of Object.keys(rest) as Array<keyof MetaPreview>) if (rest[k] === undefined) delete rest[k];
  return rest;
}
