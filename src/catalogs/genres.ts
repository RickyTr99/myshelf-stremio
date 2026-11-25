// TMDB genre IDs with their English names (used as `genre` extra options, like Cinemeta).
import type { Kind } from '../types.ts';

export const MOVIE_GENRES: Array<[number, string]> = [
  [28, 'Action'], [12, 'Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [99, 'Documentary'],
  [18, 'Drama'], [10751, 'Family'], [14, 'Fantasy'], [36, 'History'], [27, 'Horror'], [10402, 'Music'],
  [9648, 'Mystery'], [10749, 'Romance'], [878, 'Science Fiction'], [10770, 'TV Movie'], [53, 'Thriller'],
  [10752, 'War'], [37, 'Western'],
];

export const TV_GENRES: Array<[number, string]> = [
  [10759, 'Action & Adventure'], [16, 'Animation'], [35, 'Comedy'], [80, 'Crime'], [99, 'Documentary'],
  [18, 'Drama'], [10751, 'Family'], [10762, 'Kids'], [9648, 'Mystery'], [10763, 'News'], [10764, 'Reality'],
  [10765, 'Sci-Fi & Fantasy'], [10766, 'Soap'], [10767, 'Talk'], [10768, 'War & Politics'], [37, 'Western'],
];

export function genreNames(type: Kind): string[] {
  return (type === 'movie' ? MOVIE_GENRES : TV_GENRES).map(([, n]) => n);
}

export function genreIdByName(type: Kind, name: string): number | undefined {
  const n = name.trim().toLowerCase();
  if (!n || n === 'none') return undefined;
  return (type === 'movie' ? MOVIE_GENRES : TV_GENRES).find(([, g]) => g.toLowerCase() === n)?.[0];
}
