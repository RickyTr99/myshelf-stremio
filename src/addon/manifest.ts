// Stremio manifest generated from a profile.
// Home rows: optional `genre` extra. Hidden catalogs (only reachable from collections): `genre` is required, which
// keeps them out of the home in every client, with a "None" option meaning "no filter".
import { genreNames } from '../catalogs/genres.ts';
import type { ResolvedCatalog } from '../profile/resolve.ts';
import type { LoadedProfile } from '../profile/store.ts';
import { VERSION } from '../version.ts';

interface ExtraDef { name: string; isRequired?: boolean; options?: string[] }

export interface ManifestCatalog {
  id: string;
  type: string;
  name: string;
  showInHome?: boolean;
  extra: ExtraDef[];
  extraSupported: string[];
  extraRequired?: string[];
}

export function addonId(p: LoadedProfile): string {
  return `community.myshelf.${p.slug}`;
}

function supportsGenre(c: ResolvedCatalog): boolean {
  return c.source.kind === 'tmdb' || c.source.kind === 'trakt';
}

export function manifestCatalog(c: ResolvedCatalog): ManifestCatalog {
  if (c.source.kind === 'search') {
    return {
      id: c.id, type: c.type, name: c.name, showInHome: false,
      extra: [{ name: 'search', isRequired: true }, { name: 'skip', isRequired: false }],
      extraSupported: ['search', 'skip'],
      extraRequired: ['search'],
    };
  }
  const genres = supportsGenre(c) ? genreNames(c.type) : [];
  if (c.home) {
    const extra: ExtraDef[] = genres.length ? [{ name: 'genre', isRequired: false, options: genres }] : [];
    extra.push({ name: 'skip', isRequired: false });
    return { id: c.id, type: c.type, name: c.name, extra, extraSupported: extra.map((e) => e.name) };
  }
  return {
    id: c.id,
    type: c.type,
    name: c.name,
    showInHome: false,
    extra: [{ name: 'genre', isRequired: true, options: ['None', ...genres] }, { name: 'skip', isRequired: false }],
    extraSupported: ['genre', 'skip'],
    extraRequired: ['genre'],
  };
}

/**
 * `personal`: the URL names a viewer (a Nuvio profile), so its "For you" rows are listed; without one they would be
 * empty, and are left out.
 */
export function buildManifest(p: LoadedProfile, personal = false) {
  const served = p.catalogs.filter((c) => personal || c.source.kind !== 'foryou');
  const home = served.filter((c) => c.home);
  const hidden = served.filter((c) => !c.home && c.source.kind !== 'search');
  const search = p.catalogs.filter((c) => c.source.kind === 'search');
  return {
    id: addonId(p),
    version: `${VERSION.split('.').slice(0, 2).join('.')}.${Math.floor(p.updatedAt / 1000)}`,
    name: 'MyShelf',
    // Attribution required by TMDB's terms (and TheTVDB's, when episodes come from it).
    description: `${p.profile.name}: home rows, collections and details pages. This product uses the TMDB API but is not endorsed or certified by TMDB.${p.profile.episodes === 'tvdb' && p.profile.meta !== false ? ' Episode metadata provided by TheTVDB (thetvdb.com).' : ''}`,
    types: ['movie', 'series'],
    resources: p.profile.meta === false ? ['catalog'] : ['catalog', { name: 'meta', types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'tmdb:', 'kitsu:', 'mal:', 'anilist:', 'anidb:'] }],
    idPrefixes: ['tt'],
    catalogs: [...home, ...hidden, ...search].map(manifestCatalog),
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

/**
 * Collections for Nuvio, pointing to this addon; sources that are not served any more are dropped, and so are
 * "For you" rows (collections are the same for every profile, those rows are not).
 */
export function buildCollections(p: LoadedProfile) {
  const id = addonId(p);
  return (p.profile.collections ?? [])
    .map(({ homePosition: _place, ...col }) => ({
      ...col,
      folders: col.folders
        .map((f) => ({
          ...f,
          catalogSources: f.catalogSources
            .filter((s) => { const c = p.byKey.get(`${s.type}:${s.catalogId}`); return !!c && c.source.kind !== 'foryou'; })
            .map((s) => ({ ...s, addonId: id })),
        }))
        .filter((f) => f.catalogSources.length > 0),
    }))
    .filter((col) => col.folders.length > 0);
}
