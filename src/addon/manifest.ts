// Stremio manifest generated from a profile.
// Home rows: optional `genre` extra. Hidden catalogs (only reachable from collections): `genre` is required, which
// keeps them out of the home in every client, with a "None" option meaning "no filter".
import { genreNames } from '../catalogs/genres.ts';
import { enrichOne } from '../enrich.ts';
import { forYouResult, forYouRow } from '../foryou/index.ts';
import { t } from '../i18n/index.ts';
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

/** What a viewer's manifest changes: "Because you watched" rows named after the day's title, or left out without one. */
export interface Personal { names: Map<string, string>; drop: Set<string>; at?: number }

export async function personalNames(p: LoadedProfile, viewer: string): Promise<Personal> {
  const names = new Map<string, string>();
  const drop = new Set<string>();
  for (const c of p.catalogs) {
    if (c.source.kind !== 'foryou' || !c.source.because) continue;
    const key = `${c.type}:${c.id}`;
    const seed = forYouRow(viewer, { key: `${p.slug}:${key}`, type: c.type, because: c.source.because, hours: c.refreshHours }).seed;
    const title = seed ? (await enrichOne({ type: c.type, tmdb: seed }, p.profile.language).catch(() => undefined))?.name : undefined;
    if (title) names.set(key, t(p.profile.language, 'builtin.because_title', title));
    else drop.add(key);
  }
  return { names, drop, at: forYouResult(viewer)?.at };
}

/**
 * `personal`: the URL names a viewer (a Nuvio profile), so its "For you" rows are listed; without one they would be
 * empty, and are left out. The version also changes with the viewer's daily picks (row names change with them).
 */
export function buildManifest(p: LoadedProfile, personal?: Personal) {
  const served = p.catalogs
    .filter((c) => (personal ? !personal.drop.has(`${c.type}:${c.id}`) : c.source.kind !== 'foryou'))
    .map((c) => { const name = personal?.names.get(`${c.type}:${c.id}`); return name ? { ...c, name } : c; });
  const home = served.filter((c) => c.home);
  const hidden = served.filter((c) => !c.home && c.source.kind !== 'search');
  const search = p.catalogs.filter((c) => c.source.kind === 'search');
  return {
    id: addonId(p),
    version: `${VERSION.split('.').slice(0, 2).join('.')}.${Math.floor(Math.max(p.updatedAt, personal?.at ?? 0) / 1000)}`,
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
