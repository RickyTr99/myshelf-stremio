// Structural validation of a profile, with messages that point to the faulty field.
import type { CatalogDef, Profile } from '../types.ts';

const SOURCE_KINDS = new Set(['tmdb', 'tmdb_collections', 'trakt', 'mdblist', 'anime_airing', 'chart', 'merged', 'search', 'builtin']);

export class ProfileError extends Error {}

function fail(msg: string): never {
  throw new ProfileError(msg);
}

export function validateProfile(input: unknown): Profile {
  if (!input || typeof input !== 'object') fail('profile: not an object');
  const p = input as Partial<Profile>;
  if (typeof p.name !== 'string' || !p.name.trim()) fail('profile.name: required');
  const language = typeof p.language === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(p.language) ? p.language : 'en-US';
  const region = typeof p.region === 'string' && /^[A-Z]{2}$/.test(p.region) ? p.region : 'US';
  if (!Array.isArray(p.catalogs)) fail('profile.catalogs: must be an array');

  const seen = new Set<string>();
  const catalogs = p.catalogs.map((c: Partial<CatalogDef>, i: number): CatalogDef => {
    const at = `profile.catalogs[${i}]`;
    if (!c || typeof c !== 'object') fail(`${at}: not an object`);
    if (typeof c.id !== 'string' || !/^[\w.\-]+$/.test(c.id)) fail(`${at}.id: letters, digits, "_", "-", "." only`);
    if (c.type !== 'movie' && c.type !== 'series') fail(`${at}.type: "movie" or "series"`);
    const key = `${c.type}:${c.id}`;
    if (seen.has(key)) fail(`${at}: duplicate catalog ${key}`);
    seen.add(key);
    if (!c.source || !SOURCE_KINDS.has(c.source.kind)) fail(`${at}.source.kind: one of ${[...SOURCE_KINDS].join(', ')}`);
    const s = c.source;
    if (s.kind === 'tmdb' && (typeof s.path !== 'string' || !s.path.startsWith('/'))) fail(`${at}.source.path: TMDB path like /discover/movie`);
    if (s.kind === 'trakt' && (typeof s.path !== 'string' || !s.path.startsWith('/'))) fail(`${at}.source.path: Trakt path like /movies/watched/weekly`);
    if (s.kind === 'mdblist' && !Number.isInteger(s.listId)) fail(`${at}.source.listId: number`);
    if (s.kind === 'tmdb_collections' && !Array.isArray(s.ids)) fail(`${at}.source.ids: array of TMDB collection IDs`);
    if (s.kind === 'chart' && typeof s.service !== 'string') fail(`${at}.source.service: e.g. "netflix"`);
    if (s.kind === 'merged') {
      if (!Array.isArray(s.members) || s.members.length === 0) fail(`${at}.source.members: non-empty array of catalog IDs`);
      if (s.strategy && s.strategy !== 'interleave' && s.strategy !== 'sequential') fail(`${at}.source.strategy: interleave or sequential`);
    }
    if (c.shuffle && c.shuffle !== 'daily' && c.shuffle !== 'weekly') fail(`${at}.shuffle: daily or weekly`);
    return {
      id: c.id,
      type: c.type,
      name: typeof c.name === 'string' ? c.name : '',
      ...(c.home === false ? { home: false } : {}),
      source: s,
      ...(c.shuffle ? { shuffle: c.shuffle } : {}),
      ...(c.hideUnreleased ? { hideUnreleased: true } : {}),
      ...(c.posterShape && c.posterShape !== 'poster' ? { posterShape: c.posterShape } : {}),
    };
  });

  return {
    name: p.name.trim(),
    language,
    region,
    catalogs,
    ...(Array.isArray(p.collections) ? { collections: p.collections } : {}),
    ...(p.search ? { search: p.search } : {}),
  };
}
