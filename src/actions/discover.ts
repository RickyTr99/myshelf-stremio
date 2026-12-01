// Choices for TMDB /discover rows, shared by the editor's guided form and MCP: genres in the profile's language and
// the streaming services' provider IDs.
import { MOVIE_GENRES, TV_GENRES } from '../catalogs/genres.ts';
import { SERVICES } from '../catalogs/services.ts';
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
  };
}
