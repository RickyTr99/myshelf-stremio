// Structural validation of a profile, with messages that point to the faulty field.
import { BECAUSE_ROWS } from '../foryou/score.ts';
import { DEFAULT_REFRESH, REFRESH_CHOICES } from '../foryou/index.ts';
import type { CatalogDef, NuvioApp, NuvioCollection, Profile } from '../types.ts';

const SOURCE_KINDS = new Set(['tmdb', 'tmdb_collections', 'trakt', 'mdblist', 'anime_airing', 'chart', 'addon', 'list', 'merged', 'search', 'foryou', 'builtin']);

export class ProfileError extends Error {}

function fail(msg: string): never {
  throw new ProfileError(msg);
}

const TILE_SHAPES = new Set(['POSTER', 'LANDSCAPE', 'SQUARE']);
const VIEW_MODES = new Set(['TABBED_GRID', 'ROWS', 'FOLLOW_LAYOUT']);
/** Titles of a `list` row. */
export const LIST_MAX = 500;
export const LIST_ITEM = /^(tt\d+|tmdb:\d+)$/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim() !== '';

/**
 * Nuvio collections are stored as Nuvio reads them (unknown fields kept for the client); only what MyShelf and Nuvio
 * rely on is checked: IDs, titles, catalog sources, and the enum fields (values from Nuvio's own models).
 */
function validateCollections(input: unknown): NuvioCollection[] {
  if (!Array.isArray(input)) fail('profile.collections: must be an array');
  const ids = new Set<string>();
  return input.map((col, i) => {
    const at = `profile.collections[${i}]`;
    if (!isObj(col)) fail(`${at}: not an object`);
    if (!nonEmpty(col.id) || ids.has(col.id as string)) fail(`${at}.id: required and unique`);
    ids.add(col.id as string);
    if (typeof col.title !== 'string') fail(`${at}.title: required`);
    if (col.viewMode != null && !VIEW_MODES.has(col.viewMode as string)) fail(`${at}.viewMode: one of ${[...VIEW_MODES].join(', ')}`);
    if (col.homePosition != null && !(Number.isInteger(col.homePosition) && (col.homePosition as number) >= 0)) fail(`${at}.homePosition: whole number ≥ 0`);
    if (!Array.isArray(col.folders)) fail(`${at}.folders: must be an array`);
    const folders = col.folders.map((f: unknown, j: number) => {
      const fat = `${at}.folders[${j}]`;
      if (!isObj(f)) fail(`${fat}: not an object`);
      if (!nonEmpty(f.id) || ids.has(f.id as string)) fail(`${fat}.id: required and unique`);
      ids.add(f.id as string);
      if (typeof f.title !== 'string') fail(`${fat}.title: required`);
      if (f.tileShape != null && !TILE_SHAPES.has(f.tileShape as string)) fail(`${fat}.tileShape: one of ${[...TILE_SHAPES].join(', ')}`);
      if (!Array.isArray(f.catalogSources)) fail(`${fat}.catalogSources: must be an array`);
      const catalogSources = f.catalogSources.map((s: unknown, k: number) => {
        if (!isObj(s) || (s.type !== 'movie' && s.type !== 'series') || !nonEmpty(s.catalogId)) {
          fail(`${fat}.catalogSources[${k}]: { type: movie|series, catalogId }`);
        }
        return { addonId: typeof s.addonId === 'string' ? s.addonId : '', type: s.type, catalogId: s.catalogId as string, genre: typeof s.genre === 'string' ? s.genre : null };
      });
      return { ...f, id: f.id as string, title: f.title as string, catalogSources };
    });
    return { ...col, id: col.id as string, title: col.title as string, folders };
  });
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
    let s = c.source;
    if (s.kind === 'list') {
      if (!Array.isArray(s.items) || !s.items.length) fail(`${at}.source.items: non-empty array of IDs (tt… or tmdb:…)`);
      const bad = s.items.findIndex((x) => typeof x !== 'string' || !LIST_ITEM.test(x));
      if (bad >= 0) fail(`${at}.source.items[${bad}]: IMDb ID (tt…) or TMDB ID (tmdb:…)`);
      const items = [...new Set(s.items)];
      if (items.length > LIST_MAX) fail(`${at}.source.items: at most ${LIST_MAX} titles`);
      s = { kind: 'list', items };
    }
    if (s.kind === 'tmdb' && (typeof s.path !== 'string' || !s.path.startsWith('/'))) fail(`${at}.source.path: TMDB path like /discover/movie`);
    if (s.kind === 'trakt' && (typeof s.path !== 'string' || !s.path.startsWith('/'))) fail(`${at}.source.path: Trakt path like /movies/watched/weekly`);
    if (s.kind === 'trakt' && s.params !== undefined) {
      const p = s.params as unknown;
      if (!p || typeof p !== 'object' || Array.isArray(p) || Object.values(p).some((v) => typeof v !== 'string' && typeof v !== 'number')) {
        fail(`${at}.source.params: object of Trakt filters, e.g. {"genres":"horror","years":"2020-2025"}`);
      }
    }
    if (s.kind === 'foryou') {
      const n = s.because;
      if (n !== undefined && !(Number.isInteger(n) && n >= 1 && n <= BECAUSE_ROWS)) fail(`${at}.source.because: row number 1-${BECAUSE_ROWS}`);
      s = n ? { kind: 'foryou', because: n } : { kind: 'foryou' };
    }
    if (s.kind === 'mdblist' && !Number.isInteger(s.listId)) fail(`${at}.source.listId: number`);
    if (s.kind === 'tmdb_collections' && !Array.isArray(s.ids)) fail(`${at}.source.ids: array of TMDB collection IDs`);
    if (s.kind === 'chart' && typeof s.service !== 'string') fail(`${at}.source.service: e.g. "netflix"`);
    if (s.kind === 'addon') {
      if (typeof s.url !== 'string' || !/^https?:\/\/[^/]+/.test(s.url)) fail(`${at}.source.url: manifest URL (http/https)`);
      if (!nonEmpty(s.catalog)) fail(`${at}.source.catalog: catalog ID from the addon's manifest`);
    }
    if (s.kind === 'merged') {
      if (!Array.isArray(s.members) || s.members.length === 0) fail(`${at}.source.members: non-empty array of catalog IDs`);
      if (s.strategy && s.strategy !== 'interleave' && s.strategy !== 'sequential') fail(`${at}.source.strategy: interleave or sequential`);
    }
    if (c.shuffle && c.shuffle !== 'daily' && c.shuffle !== 'weekly') fail(`${at}.shuffle: daily or weekly`);
    if (c.refreshHours !== undefined && !(REFRESH_CHOICES as readonly number[]).includes(c.refreshHours)) fail(`${at}.refreshHours: ${REFRESH_CHOICES.join(', ')}`);
    return {
      id: c.id,
      type: c.type,
      name: typeof c.name === 'string' ? c.name : '',
      ...(c.home === false ? { home: false } : {}),
      source: s,
      ...(c.shuffle ? { shuffle: c.shuffle } : {}),
      ...(c.refreshHours && c.refreshHours !== DEFAULT_REFRESH ? { refreshHours: c.refreshHours } : {}),
      ...(c.hideUnreleased ? { hideUnreleased: true } : {}),
      ...(c.dedupe ? { dedupe: true } : {}),
      ...(c.posterShape && c.posterShape !== 'poster' ? { posterShape: c.posterShape } : {}),
    };
  });

  return {
    name: p.name.trim(),
    language,
    region,
    catalogs,
    ...(p.collections != null ? { collections: validateCollections(p.collections) } : {}),
    ...(p.search ? { search: p.search } : {}),
    ...(p.meta === false ? { meta: false } : {}),
    ...(p.episodes === 'tvdb' ? { episodes: 'tvdb' as const } : {}),
    ...nuvioApp(p.nuvio, seen),
  };
}

/** Nuvio app settings: booleans kept when set, hero rows among the profile's. Nothing set → no field. */
function nuvioApp(input: unknown, rows: Set<string>): { nuvio?: NuvioApp } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const n = input as Record<string, unknown>;
  const out: NuvioApp = {};
  for (const k of ['cleanNames', 'addonMeta', 'addonOrder'] as const) if (typeof n[k] === 'boolean') out[k] = n[k];
  if (Array.isArray(n.hero)) {
    const hero = [...new Set(n.hero.filter((x): x is string => typeof x === 'string' && rows.has(x)))];
    if (hero.length) out.hero = hero;
  }
  return Object.keys(out).length ? { nuvio: out } : {};
}
