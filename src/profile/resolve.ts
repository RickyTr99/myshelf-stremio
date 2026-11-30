// From a profile to the full list of catalogs it serves: its own catalogs, the predefined ones referenced by
// collections or merged rows, and the search catalogs. Catalogs whose API key is missing are left out.
import { keys } from '../secrets.ts';
import { resolveBuiltin } from '../catalogs/registry.ts';
import { t } from '../i18n/index.ts';
import { log } from '../log.ts';
import type { CatalogDef, Kind, Profile, SourceDef } from '../types.ts';

export type ConcreteSource = Exclude<SourceDef, { kind: 'builtin' }>;

export interface ResolvedCatalog extends Omit<CatalogDef, 'source'> {
  source: ConcreteSource;
  home: boolean;
}

export interface Unavailable { id: string; type: Kind; reason: string }

export interface ResolvedProfile {
  catalogs: ResolvedCatalog[];
  byKey: Map<string, ResolvedCatalog>;
  unavailable: Unavailable[];
}

export const SEARCH_ID = 'myshelf.search';
export const SEARCH_ANIME_ID = 'myshelf.search.anime';

export const catalogKey = (type: string, id: string) => `${type}:${id}`;

/** Why a source cannot run right now (missing key), or undefined. */
export function missingKey(source: ConcreteSource): string | undefined {
  if (!keys.tmdb()) return 'TMDB_TOKEN';
  if (source.kind === 'trakt' && !keys.trakt()) return 'TRAKT_CLIENT_ID';
  if (source.kind === 'mdblist' && !keys.mdblist()) return 'MDBLIST_API_KEY';
  return undefined;
}

export function typeFromId(id: string): Kind | undefined {
  if (id.endsWith('_movies')) return 'movie';
  if (id.endsWith('_series')) return 'series';
  return undefined;
}

export function resolveProfile(profile: Profile): ResolvedProfile {
  const catalogs: ResolvedCatalog[] = [];
  const byKey = new Map<string, ResolvedCatalog>();
  const unavailable: Unavailable[] = [];
  const lang = profile.language;

  const add = (def: CatalogDef, home: boolean): void => {
    const key = catalogKey(def.type, def.id);
    if (byKey.has(key)) return;
    let source = def.source;
    let name = def.name;
    if (source.kind === 'builtin') {
      const b = resolveBuiltin(def.id, lang);
      if (!b || b.type !== def.type) {
        unavailable.push({ id: def.id, type: def.type, reason: 'unknown catalog' });
        return;
      }
      source = b.source;
      name ||= b.name;
    }
    const missing = missingKey(source as ConcreteSource);
    if (missing) {
      unavailable.push({ id: def.id, type: def.type, reason: `${missing} missing` });
      return;
    }
    const c: ResolvedCatalog = { ...def, name, home, source: source as ConcreteSource };
    catalogs.push(c);
    byKey.set(key, c);
  };

  // Referenced IDs (merged members, collections) that are not declared become hidden predefined catalogs.
  const addReferenced = (id: string, type: Kind): void => {
    if (byKey.has(catalogKey(type, id)) || unavailable.some((u) => u.id === id && u.type === type)) return;
    add({ id, type, name: '', source: { kind: 'builtin' } }, false);
  };

  const declared = profile.catalogs;
  // Declared first (keeps the home order), then members of merged rows, then collection sources.
  for (const def of declared) {
    if (def.source.kind !== 'merged') add(def, def.home !== false);
  }
  const declaredMerged = new Map(
    declared.filter((d) => d.source.kind === 'merged').map((d) => [catalogKey(d.type, d.id), d] as const),
  );
  const memberKey = (def: CatalogDef, m: string) => catalogKey(typeFromId(m) ?? def.type, m);
  for (const def of declared) {
    if (def.source.kind !== 'merged') continue;
    for (const m of def.source.members) if (!declaredMerged.has(memberKey(def, m))) addReferenced(m, typeFromId(m) ?? def.type);
  }
  // Merged rows are added after their members so they can drop the unavailable ones; a merged row that has merged
  // members waits for them, wherever they are declared (a cycle leaves the rows involved unavailable).
  const pending = [...declaredMerged.values()];
  for (let progress = true; pending.length && progress; ) {
    progress = false;
    for (let i = 0; i < pending.length; i++) {
      const def = pending[i];
      if (def.source.kind !== 'merged') continue;
      if (def.source.members.some((m) => pending.some((d) => catalogKey(d.type, d.id) === memberKey(def, m) && d !== def))) continue;
      pending.splice(i--, 1);
      progress = true;
      const members = def.source.members.filter((m) => byKey.has(memberKey(def, m)));
      if (members.length === 0) unavailable.push({ id: def.id, type: def.type, reason: 'no available members' });
      else add({ ...def, source: { ...def.source, members } }, def.home !== false);
    }
  }
  for (const def of pending) unavailable.push({ id: def.id, type: def.type, reason: 'no available members' });
  const ordered: ResolvedCatalog[] = [];
  for (const def of declared) {
    const c = byKey.get(catalogKey(def.type, def.id));
    if (c && !ordered.includes(c)) ordered.push(c);
  }
  for (const c of catalogs) if (!ordered.includes(c)) ordered.push(c);
  catalogs.length = 0;
  catalogs.push(...ordered);

  for (const col of profile.collections ?? []) {
    for (const f of col.folders ?? []) {
      for (const s of f.catalogSources ?? []) {
        if (s.type === 'movie' || s.type === 'series') addReferenced(s.catalogId, s.type);
      }
    }
  }

  if (profile.search?.enabled !== false && keys.tmdb()) {
    // Anime in a row of their own (films and series), and then not among the other results.
    const anime = profile.search?.anime !== false;
    const search = (id: string, type: Kind, name: string, source: ResolvedCatalog['source']) => {
      const c: ResolvedCatalog = { id, type, name, home: false, source };
      catalogs.push(c);
      byKey.set(catalogKey(type, id), c);
    };
    for (const type of ['movie', 'series'] as const) {
      search(SEARCH_ID, type, t(lang, 'builtin.search'), { kind: 'search', ...(anime ? { noAnime: true } : {}) });
    }
    if (anime) {
      for (const type of ['movie', 'series'] as const) {
        search(SEARCH_ANIME_ID, type, t(lang, 'builtin.search_anime'), { kind: 'search', anime: true });
      }
    }
  }

  if (unavailable.length) {
    log.debug(`profile "${profile.name}": ${unavailable.length} catalogs unavailable`, unavailable.slice(0, 10));
  }
  return { catalogs, byKey, unavailable };
}
