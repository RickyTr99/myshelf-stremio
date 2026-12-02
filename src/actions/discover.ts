// Choices for TMDB /discover rows, shared by the editor's guided form and MCP: genres in the profile's language and
// the streaming services' provider IDs, ready-made topics (TMDB keywords); keyword search and names.
import { MOVIE_GENRES, TV_GENRES } from '../catalogs/genres.ts';
import { SERVICES } from '../catalogs/services.ts';
import { TOPICS } from '../catalogs/topics.ts';
import { tmdbGet } from '../sources/tmdb.ts';
import { requireProfile } from './profiles.ts';

export async function discoverOptions(slug: string) {
  const sp = requireProfile(slug);
  const genres = async (t: 'movie' | 'tv', fallback: Array<[number, string]>) => {
    try {
      const r = await tmdbGet<{ genres: Array<{ id: number; name: string }> }>(`/genre/${t}/list`, { language: sp.profile.language }, 7 * 86400);
      return r.genres;
    } catch {
      return fallback.map(([id, name]) => ({ id, name }));
    }
  };
  return {
    genres: { movie: await genres('movie', MOVIE_GENRES), series: await genres('tv', TV_GENRES) },
    services: Object.values(SERVICES).map((s) => ({ label: s.label, provider: String(s.provider) })),
    topics: TOPICS.map((t) => ({ key: t.key, keyword: String(t.keyword), name: t.name })),
  };
}

export interface Keyword { id: string; name: string }

/** TMDB keywords matching a text (names are English), for with_keywords / without_keywords. */
export async function searchKeywords(query: string): Promise<Keyword[]> {
  const q = query.trim().slice(0, 80);
  if (!q) return [];
  const r = await tmdbGet<{ results: Array<{ id: number; name: string }> }>('/search/keyword', { query: q }, 7 * 86400);
  return r.results.slice(0, 12).map((k) => ({ id: String(k.id), name: k.name }));
}

/** Names of keyword IDs (unknown or failing ones are left out). */
export async function keywordNames(ids: string[]): Promise<Keyword[]> {
  const out = await Promise.all(ids.filter((id) => /^\d{1,9}$/.test(id)).slice(0, 30).map(async (id) => {
    try {
      const k = await tmdbGet<{ id: number; name: string }>(`/keyword/${id}`, {}, 30 * 86400);
      return { id, name: k.name };
    } catch {
      return null;
    }
  }));
  return out.filter((k): k is Keyword => !!k);
}
