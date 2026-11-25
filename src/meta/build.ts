// Full Stremio meta (the details page) from TMDB, in the profile's language with English as fallback.
// Series list every episode; anime episodes get the Kitsu IDs stream addons expect (see anime/mapping.ts).
import { kitsuEpisodeCounts } from '../anime/kitsu.ts';
import { kitsuEpisode, showMapping } from '../anime/mapping.ts';
import { pickLogo, releaseInfo, type Details } from '../enrich.ts';
import { imdbRating } from './ratings.ts';
import { IMG, tmdbFetch } from '../sources/tmdb.ts';
import type { Kind } from '../types.ts';
import { mapLimit } from '../util/async.ts';

interface Person { id: number; name: string; profile_path?: string | null; character?: string; job?: string; department?: string; roles?: Array<{ character: string }> }
interface Video { key: string; name: string; site: string; type: string; iso_639_1: string; official?: boolean }
interface Episode {
  episode_number: number;
  season_number: number;
  name?: string;
  overview?: string;
  air_date?: string | null;
  still_path?: string | null;
  runtime?: number | null;
  vote_average?: number;
}
interface SeasonSummary { season_number: number; episode_count: number; poster_path?: string | null }

interface FullDetails extends Details {
  credits?: { cast: Person[]; crew: Person[] };
  aggregate_credits?: { cast: Person[]; crew: Person[] };
  created_by?: Person[];
  videos?: { results: Video[] };
  release_dates?: { results: Array<{ iso_3166_1: string; release_dates: Array<{ certification: string; type: number }> }> };
  content_ratings?: { results: Array<{ iso_3166_1: string; rating: string }> };
  production_countries?: Array<{ iso_3166_1: string; name: string }>;
  seasons?: SeasonSummary[];
  in_production?: boolean;
  next_episode_to_air?: unknown;
}

export interface MetaVideo {
  id: string;
  title: string;
  season: number;
  episode: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
  runtime?: string;
}

interface CastMember { name: string; character?: string; photo?: string | null; tmdbId: number }

export interface FullMeta {
  id: string;
  type: Kind;
  name: string;
  imdb_id?: string;
  description?: string;
  poster?: string;
  background?: string;
  logo?: string;
  genres?: string[];
  releaseInfo?: string;
  released?: string;
  status?: string;
  runtime?: string;
  imdbRating?: string;
  country?: string;
  cast?: string[];
  director?: string[];
  writer?: string[];
  trailers?: Array<{ source: string; type: string; name: string; ytId: string; lang: string }>;
  trailerStreams?: Array<{ ytId: string; title: string }>;
  links?: Array<{ name: string; category: string; url: string }>;
  app_extras?: { cast?: CastMember[]; directors?: CastMember[]; writers?: CastMember[]; certification?: string; seasonPosters?: Record<string, string> };
  behaviorHints?: { defaultVideoId?: string; hasScheduledVideos?: boolean };
  videos?: MetaVideo[];
}

const PLACEHOLDER = /^(episodio|episode|puntata|épisode|episodio n\.?|folge)\s*\d+$/i;
const img = (size: string, p?: string | null) => (p ? `${IMG}/${size}${p}` : undefined);
const day = (d?: string | null) => (d ? `${d}T00:00:00.000Z` : undefined);
const uniq = <T>(xs: T[]) => [...new Set(xs)];

function person(p: Person): CastMember {
  return { name: p.name, character: p.character ?? p.roles?.[0]?.character ?? undefined, photo: img('w185', p.profile_path) ?? null, tmdbId: p.id };
}

function trailers(d: FullDetails, lang2: string) {
  const vids = (d.videos?.results ?? []).filter((v) => v.site === 'YouTube' && (v.type === 'Trailer' || v.type === 'Teaser'));
  const rank = (v: Video) => (v.iso_639_1 === lang2 ? 0 : 2) + (v.type === 'Trailer' ? 0 : 1);
  return vids.sort((a, b) => rank(a) - rank(b)).slice(0, 4);
}

function certification(d: FullDetails, type: Kind, region: string): string | undefined {
  for (const c of uniq([region, 'US'])) {
    if (type === 'movie') {
      const r = d.release_dates?.results.find((x) => x.iso_3166_1 === c);
      const cert = r?.release_dates.map((x) => x.certification).find(Boolean);
      if (cert) return cert;
    } else {
      const r = d.content_ratings?.results.find((x) => x.iso_3166_1 === c)?.rating;
      if (r) return r;
    }
  }
  return undefined;
}

/** Localized details; title and overview fall back to English when TMDB has no translation. */
async function details(type: Kind, tmdbId: number, language: string): Promise<FullDetails> {
  const t = type === 'movie' ? 'movie' : 'tv';
  const lang2 = language.slice(0, 2);
  const d = await tmdbFetch<FullDetails>(`/${t}/${tmdbId}`, {
    language,
    append_to_response: type === 'movie' ? 'external_ids,images,credits,videos,release_dates' : 'external_ids,images,aggregate_credits,videos,content_ratings',
    include_image_language: `${lang2},en,null`,
    include_video_language: `${lang2},en,null`,
  });
  const untranslated = d.original_language !== lang2 && d.original_language !== 'en'
    && (type === 'movie' ? d.title === d.original_title : d.name === d.original_name);
  if (lang2 !== 'en' && (!d.overview || untranslated)) {
    const en = await tmdbFetch<FullDetails>(`/${t}/${tmdbId}`, { language: 'en-US' }).catch(() => undefined);
    if (en && !d.overview) d.overview = en.overview;
    if (en && untranslated) {
      if (type === 'movie') d.title = en.title;
      else d.name = en.name;
    }
  }
  return d;
}

function common(type: Kind, d: FullDetails, lang2: string, region: string): FullMeta {
  const imdb = d.external_ids?.imdb_id || d.imdb_id || undefined;
  const credits = type === 'movie' ? d.credits : d.aggregate_credits;
  const cast = (credits?.cast ?? []).slice(0, 20).map(person);
  const directors = type === 'movie' ? (credits?.crew ?? []).filter((p) => p.job === 'Director').map(person) : [];
  const writers = type === 'movie'
    ? (credits?.crew ?? []).filter((p) => p.department === 'Writing').map(person)
    : (d.created_by ?? []).map(person);
  const uniqPeople = (xs: CastMember[]) => xs.filter((p, i) => xs.findIndex((q) => q.tmdbId === p.tmdbId) === i).slice(0, 6);
  const tr = trailers(d, lang2);
  const date = type === 'movie' ? d.release_date : d.first_air_date;
  const runtime = type === 'movie' ? d.runtime : d.episode_run_time?.[0];
  const rating = d.vote_count && d.vote_average ? d.vote_average.toFixed(1) : undefined;
  const search = (name: string) => `stremio:///search?search=${encodeURIComponent(name)}`;
  const links = [
    ...(imdb && rating ? [{ name: rating, category: 'imdb', url: `https://imdb.com/title/${imdb}` }] : []),
    ...directors.slice(0, 3).map((p) => ({ name: p.name, category: 'Directors', url: search(p.name) })),
    ...writers.slice(0, 3).map((p) => ({ name: p.name, category: 'Writers', url: search(p.name) })),
    ...cast.slice(0, 10).map((p) => ({ name: p.name, category: 'Cast', url: search(p.name) })),
  ];
  return {
    id: imdb ?? `tmdb:${d.id}`,
    type,
    name: (type === 'movie' ? d.title : d.name) ?? '',
    imdb_id: imdb,
    description: d.overview || undefined,
    poster: img('w500', d.poster_path),
    background: img('original', d.backdrop_path),
    logo: pickLogo(d, lang2),
    genres: d.genres?.map((g) => g.name),
    releaseInfo: releaseInfo(type, d),
    released: day(date),
    status: d.status || undefined,
    runtime: runtime ? `${runtime} min` : undefined,
    imdbRating: rating,
    country: d.production_countries?.[0]?.name,
    cast: cast.map((p) => p.name),
    director: directors.length ? uniq(directors.map((p) => p.name)) : undefined,
    writer: writers.length ? uniq(writers.map((p) => p.name)) : undefined,
    trailers: tr.map((v) => ({ source: v.key, type: v.type, name: v.name, ytId: v.key, lang: v.iso_639_1 })),
    trailerStreams: tr.map((v) => ({ ytId: v.key, title: v.name })),
    links,
    app_extras: {
      cast,
      directors: uniqPeople(directors),
      writers: uniqPeople(writers),
      certification: certification(d, type, region),
    },
  };
}

/** Replace TMDB's rating with IMDb's when MDBList has it. */
function useImdbRating(m: FullMeta, rating: string | undefined): void {
  if (!rating) return;
  m.imdbRating = rating;
  const link = m.links?.find((l) => l.category === 'imdb');
  if (link) link.name = rating;
  else if (m.imdb_id) m.links?.unshift({ name: rating, category: 'imdb', url: `https://imdb.com/title/${m.imdb_id}` });
}

export async function buildMovie(tmdbId: number, language: string, region: string): Promise<FullMeta> {
  const lang2 = language.slice(0, 2);
  const [d, rating] = await Promise.all([details('movie', tmdbId, language), imdbRating('movie', tmdbId)]);
  const m = common('movie', d, lang2, region);
  useImdbRating(m, rating);
  m.behaviorHints = { defaultVideoId: m.id };
  return m;
}

/** Episodes of one season, in the profile's language with English names and overviews where missing. */
async function season(tmdbId: number, n: number, language: string): Promise<Episode[]> {
  const s = await tmdbFetch<{ episodes: Episode[] }>(`/tv/${tmdbId}/season/${n}`, { language });
  const eps = s.episodes ?? [];
  const lacking = (e: Episode) => !e.overview || !e.name || PLACEHOLDER.test(e.name.trim());
  if (!language.startsWith('en') && eps.some(lacking)) {
    const en = await tmdbFetch<{ episodes: Episode[] }>(`/tv/${tmdbId}/season/${n}`, { language: 'en-US' }).catch(() => undefined);
    const byNum = new Map((en?.episodes ?? []).map((e) => [e.episode_number, e]));
    for (const e of eps) {
      const x = byNum.get(e.episode_number);
      if (!x) continue;
      if (!e.overview) e.overview = x.overview;
      if ((!e.name || PLACEHOLDER.test(e.name.trim())) && x.name && !PLACEHOLDER.test(x.name.trim())) e.name = x.name;
    }
  }
  return eps;
}

export async function buildSeries(tmdbId: number, language: string, region: string): Promise<FullMeta> {
  const lang2 = language.slice(0, 2);
  const [d, rating] = await Promise.all([details('series', tmdbId, language), imdbRating('series', tmdbId)]);
  const m = common('series', d, lang2, region);
  useImdbRating(m, rating);
  const seasons = (d.seasons ?? []).filter((s) => s.episode_count > 0).sort((a, b) => a.season_number - b.season_number);
  const all = (await mapLimit(seasons, 4, (s) => season(tmdbId, s.season_number, language))).flat();

  const mapping = showMapping(tmdbId);
  const counts = mapping.kind === 'absolute'
    ? await kitsuEpisodeCounts([mapping.entry.kitsu])
    : mapping.kind === 'seasons' ? await kitsuEpisodeCounts(mapping.entries.map((e) => e.kitsu)) : new Map<number, number>();
  const fits = (kitsu: number, ep: number) => ep <= (counts.get(kitsu) ?? Infinity);

  // Absolute number of each regular episode (seasons ≥ 1 in order), for one-entry anime.
  const regular = all.filter((e) => e.season_number > 0).sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
  const absolute = new Map(regular.map((e, i) => [e, i + 1]));

  m.videos = all.map((e) => {
    let id = `${m.id}:${e.season_number}:${e.episode_number}`;
    let title = e.name?.trim() || `${e.episode_number}`;
    if (e.season_number > 0 && mapping.kind === 'absolute') {
      const abs = absolute.get(e)!;
      if (fits(mapping.entry.kitsu, abs)) id = `kitsu:${mapping.entry.kitsu}:${abs}`;
      if (d.seasons!.filter((s) => s.season_number > 0).length > 1) title = `${abs}. ${title}`;
    } else if (e.season_number > 0 && mapping.kind === 'seasons') {
      const k = kitsuEpisode(mapping.entries, e.season_number, e.episode_number);
      if (k && fits(k.kitsu, k.episode)) id = `kitsu:${k.kitsu}:${k.episode}`;
    }
    return {
      id,
      title,
      season: e.season_number,
      episode: e.episode_number,
      released: day(e.air_date),
      overview: e.overview || undefined,
      thumbnail: img('w500', e.still_path),
      runtime: e.runtime ? `${e.runtime} min` : undefined,
    };
  });
  // TMDB often leaves the show's runtime empty: use the typical episode's.
  if (!m.runtime) {
    const rt = regular.map((e) => e.runtime).filter((r): r is number => !!r).sort((a, b) => a - b);
    if (rt.length) m.runtime = `${rt[Math.floor(rt.length / 2)]} min`;
  }
  const posters = Object.fromEntries(seasons.filter((s) => s.poster_path).map((s) => [String(s.season_number), img('w500', s.poster_path)!]));
  if (Object.keys(posters).length) m.app_extras!.seasonPosters = posters;
  m.behaviorHints = { hasScheduledVideos: Boolean(d.in_production || d.next_episode_to_air) };
  return m;
}
