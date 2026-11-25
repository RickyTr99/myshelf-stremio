// Import of a profile exported from Xperience (interoperability). Only the catalog part is read; streams, AI and
// other features are ignored. Everything is translated into our own format: Xperience's catalog IDs become ours
// (`translateId`), its user-made catalogs get readable IDs from their names, and images hosted by it are dropped.
import { resolveBuiltin } from '../catalogs/registry.ts';
import type { CatalogDef, Kind, NuvioCollection, Profile, SourceDef, TmdbParams } from '../types.ts';
import { SEARCH_ANIME_ID, SEARCH_ID, typeFromId } from './resolve.ts';

interface XRow { catalog_id: string; enabled: boolean; position: number; custom_name?: string }
interface XMerged { id: string; label: string; kind: Kind; members: string[]; strategy: string }
interface XList { id: string; provider: string; label: string; kind: Kind }
interface XOverride { shuffle?: 'daily' | 'weekly'; hide_unreleased?: boolean; poster_shape?: string }
interface XConfig {
  language?: string;
  home_rows?: XRow[];
  merged_catalogs?: XMerged[];
  custom_lists?: XList[];
  catalog_name_overrides?: Record<string, string>;
  catalog_overrides?: Record<string, XOverride>;
  discover_catalogs?: Record<string, { filters: Record<string, string | number>; sort_by?: string }>;
  collections?: NuvioCollection[];
  search?: { enabled?: boolean; separate_anime?: boolean };
}
export interface XExport { exportType?: string; name?: string; config: XConfig }

/**
 * Collections exported by Xperience point their covers, backdrops and logos to Xperience's own CDN.
 * Those images are not ours and would vanish with the service: drop every such reference.
 */
export function stripHostedImages<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripHostedImages) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v === 'string' && /xperience-app\.com/i.test(v)) out[k] = null;
      else if (k === 'defaultCoverSlug' || k === 'coverSetId' || k === 'backdropSetId') out[k] = null;
      else out[k] = stripHostedImages(v);
    }
    // A folder whose title was drawn on the removed cover would become a blank tile: show the title again.
    if (out.hideTitle === true && !out.coverImageUrl && !out.customCoverImageUrl && !out.coverEmoji) out.hideTitle = false;
    return out as T;
  }
  return value;
}

/** Xperience catalog ID stem (without _movies/_series) → ours. Only for IDs whose name differs. */
const RENAMED: Array<[RegExp, string]> = [
  [/^snoak_latest_(.+)$/, 'service_$1_latest'],
  [/^snoak_(.+)_top10$/, 'chart_$1'],
  [/^kb_crunchyroll_top50$/, 'service_crunchyroll_top50'],
  [/^streaming_(.+)$/, 'service_$1'],
  [/^label_hbo(.*)$/, 'studio_hbo$1'],
  [/^studio_marvel_(spiderman|xmen|avengers)$/, 'franchise_$1'],
  [/^studio_dc_(batman|superman|dceu)$/, 'franchise_$1'],
  [/^studio_dcu$/, 'franchise_dcu'],
  [/^collection_mcu$/, 'franchise_mcu'],
  [/^discover_all$/, 'tmdb_all'],
  [/^(trending|now_playing|upcoming|airing_today|on_the_air|top_rated)$/, 'tmdb_$1'],
  [/^new_latest_digital$/, 'tmdb_new_digital'],
  [/^mdblist_list_(\d+)$/, 'mdblist_$1'],
];

/** Translate one of Xperience's predefined catalog IDs into ours; unknown IDs are returned unchanged. */
export function translateId(id: string): string {
  if (id === 'xperience.search') return SEARCH_ID;
  if (id === 'xperience.search.anime') return SEARCH_ANIME_ID;
  // collection_mcu has no type suffix (movies only).
  const m = /^(.+)_(movies|series)$/.exec(id) ?? (id === 'collection_mcu' ? [id, id, 'movies'] : null);
  if (!m) return id;
  for (const [re, to] of RENAMED) if (re.test(m[1])) return `${m[1].replace(re, to)}_${m[2]}`;
  return id;
}

/** "Documentari: nuovi in streaming" → "documentari_nuovi_in_streaming". */
export function idSlug(s: string): string {
  return s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'catalog';
}

export function isXperienceExport(x: unknown): x is XExport {
  return !!x && typeof x === 'object' && (x as XExport).exportType === 'xperienceProfile' && typeof (x as XExport).config === 'object';
}

const LANG_REGION: Record<string, string> = { it: 'IT', en: 'US', de: 'DE', fr: 'FR', es: 'ES', pt: 'BR', nl: 'NL' };

/** camelCase discover filters → TMDB query parameters. */
export function convertFilters(filters: Record<string, string | number>, type: Kind, sortBy?: string): TmdbParams {
  const date = type === 'movie' ? 'primary_release_date' : 'first_air_date';
  const out: TmdbParams = {};
  for (const [k, v] of Object.entries(filters)) {
    if (v === '' || v === null || v === undefined) continue;
    switch (k) {
      case 'year': out[type === 'movie' ? 'primary_release_year' : 'first_air_date_year'] = v; break;
      case 'releaseDateGte': out[`${date}.gte`] = v; break;
      case 'releaseDateLte': out[`${date}.lte`] = v; break;
      case 'runtimeGte': out['with_runtime.gte'] = v; break;
      case 'runtimeLte': out['with_runtime.lte'] = v; break;
      default: {
        const m = /^(.*?)(Gte|Lte)?$/.exec(k)!;
        const snake = m[1].replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
        out[m[2] ? `${snake}.${m[2].toLowerCase()}` : snake] = v;
      }
    }
  }
  if (sortBy) {
    // "Newest first" lists without an upper bound would show titles not out yet.
    out.sort_by = type === 'series' ? sortBy.replace('primary_release_date', 'first_air_date') : sortBy;
    if (/_date\.desc$/.test(sortBy) && out[`${date}.lte`] === undefined) out[`${date}.lte`] = '$today';
  }
  return out;
}

export function importXperience(x: XExport, opts: { name?: string; region?: string } = {}): Profile {
  const c = x.config;
  const lang2 = (c.language || 'en').slice(0, 2);
  const language = lang2 === 'en' ? 'en-US' : `${lang2}-${LANG_REGION[lang2] ?? lang2.toUpperCase()}`;
  const region = opts.region ?? LANG_REGION[lang2] ?? 'US';
  const overrides = c.catalog_overrides ?? {};
  const names = c.catalog_name_overrides ?? {};
  const merged = new Map((c.merged_catalogs ?? []).map((m) => [m.id, m]));
  const lists = new Map((c.custom_lists ?? []).map((l) => [l.id, l]));

  const extras = (id: string): Partial<CatalogDef> => {
    const o = overrides[id] ?? {};
    return {
      ...(o.shuffle ? { shuffle: o.shuffle } : {}),
      ...(o.hide_unreleased ? { hideUnreleased: true } : {}),
      ...(o.poster_shape === 'landscape' || o.poster_shape === 'square' ? { posterShape: o.poster_shape } : {}),
    };
  };

  // User-made catalogs (discover filters, merged rows) have opaque IDs: name them after their label.
  const typeOf = (id: string): Kind | undefined => merged.get(id)?.kind ?? lists.get(id)?.kind ?? typeFromId(translateId(id));
  const labelOf = (id: string, customName?: string) => customName || names[id] || merged.get(id)?.label || lists.get(id)?.label;
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const customNames = new Map((c.home_rows ?? []).map((r) => [r.catalog_id, r.custom_name]));
  const ourId = (id: string): string => {
    const known = ids.get(id);
    if (known) return known;
    let out = translateId(id);
    const type = typeOf(id);
    const label = labelOf(id, customNames.get(id));
    if ((merged.has(id) || c.discover_catalogs?.[id]) && type && label) {
      const base = `${idSlug(label)}_${type === 'movie' ? 'movies' : 'series'}`;
      out = base;
      for (let n = 2; taken.has(out); n++) out = base.replace(/_(movies|series)$/, `_${n}_$1`);
    }
    taken.add(out);
    ids.set(id, out);
    return out;
  };

  const toDef = (id: string, home: boolean, customName?: string): CatalogDef | undefined => {
    const m = merged.get(id);
    const type = typeOf(id);
    if (!type) return undefined;
    const newId = ourId(id);
    let source: SourceDef = { kind: 'builtin' };
    const disc = c.discover_catalogs?.[id];
    if (m) source = { kind: 'merged', members: m.members.map(ourId), strategy: m.strategy === 'sequential' ? 'sequential' : 'interleave' };
    else if (disc) source = { kind: 'tmdb', path: type === 'movie' ? '/discover/movie' : '/discover/tv', params: convertFilters(disc.filters, type, disc.sort_by) };
    const name = labelOf(id, customName) || resolveBuiltin(newId, language)?.name || newId;
    return { id: newId, type, name, ...(home ? {} : { home: false }), source, ...extras(id) };
  };

  const catalogs: CatalogDef[] = [];
  const rows = [...(c.home_rows ?? [])].sort((a, b) => a.position - b.position);
  for (const r of rows) {
    const d = toDef(r.catalog_id, r.enabled, r.custom_name);
    if (d) catalogs.push(d);
  }

  // Overrides (daily shuffle, names) of catalogs that only appear inside collections.
  const declared = new Set(catalogs.map((d) => `${d.type}:${d.id}`));
  for (const col of c.collections ?? []) {
    for (const f of col.folders ?? []) {
      for (const s of f.catalogSources ?? []) {
        if (!overrides[s.catalogId] && !names[s.catalogId] && !c.discover_catalogs?.[s.catalogId]) continue;
        const d = toDef(s.catalogId, false);
        if (d && d.type === s.type && !declared.has(`${d.type}:${d.id}`)) {
          catalogs.push(d);
          declared.add(`${d.type}:${d.id}`);
        }
      }
    }
  }

  // Collections: our catalog IDs, no addon ID (set when served), no images hosted by Xperience.
  const collections = stripHostedImages(c.collections ?? []).map((col) => ({
    ...col,
    folders: (col.folders ?? []).map((f) => ({
      ...f,
      catalogSources: (f.catalogSources ?? []).map((s) => ({ ...s, addonId: '', catalogId: ourId(s.catalogId) })),
    })),
  }));

  return {
    name: opts.name || x.name || 'Imported',
    language,
    region,
    catalogs,
    collections,
    search: { enabled: c.search?.enabled !== false, anime: c.search?.separate_anime !== false },
  };
}
