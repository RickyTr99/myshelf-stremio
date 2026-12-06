// Shared types.

export type Kind = 'movie' | 'series';

/** A title reference returned by a source, before enrichment. */
export interface Ref {
  type: Kind;
  tmdb?: number;
  imdb?: string;
}

/** Stremio meta preview, as returned in catalog responses. */
export interface MetaPreview {
  id: string;
  type: Kind;
  name: string;
  poster?: string;
  posterShape?: 'poster' | 'landscape' | 'square';
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  released?: string;
  genres?: string[];
  imdbRating?: string;
  runtime?: string;
}

export type TmdbParams = Record<string, string | number | boolean>;

export type SourceDef =
  /** Any TMDB list endpoint, e.g. /discover/movie, /trending/tv/day, /movie/popular. */
  | { kind: 'tmdb'; path: string; params?: TmdbParams; maxItems?: number }
  /** Union of TMDB collections (franchises), sorted by release date. */
  | { kind: 'tmdb_collections'; ids: number[] }
  /** Trakt list endpoint, e.g. /movies/watched/weekly, with optional filters (genres, years, languages, ratings). Needs TRAKT_CLIENT_ID. */
  | { kind: 'trakt'; path: string; params?: Record<string, string>; maxItems?: number }
  /** MDBList list by numeric ID. Needs MDBLIST_API_KEY. */
  | { kind: 'mdblist'; listId: number }
  /** Anime with an episode aired in the last `days` days (AniList). */
  | { kind: 'anime_airing'; days?: number }
  /** "Top 10" of a streaming service, approximated with TMDB (src/sources/chart.ts). */
  | { kind: 'chart'; service: string; region?: string }
  /** A catalog of another Stremio addon (manifest URL + catalog ID); IMDb or TMDB IDs only. */
  | { kind: 'addon'; url: string; catalog: string; maxItems?: number }
  /** Hand-picked titles in the given order: IMDb IDs (tt…) or TMDB IDs (tmdb:…), of the row's type; at most 500. */
  | { kind: 'list'; items: string[] }
  /** Several catalogs of this profile in one row. */
  | { kind: 'merged'; members: string[]; strategy?: 'interleave' | 'sequential' }
  /**
   * "For you": titles picked from the watch history (and a sample of the library) of the Nuvio profile reading the
   * addon (`/<token>/v/<viewer>/…`). `because`: instead, row N of "Because you watched X" (X drawn every day).
   */
  | { kind: 'foryou'; because?: number }
  /** Text search (needs the `search` extra): only anime, or all but anime when they have their own row. */
  | { kind: 'search'; anime?: boolean; noAnime?: boolean }
  /** Resolve from the catalog ID (predefined catalogs: genre_*, studio_*, streaming_*…). */
  | { kind: 'builtin' };

export interface CatalogDef {
  id: string;
  type: Kind;
  name: string;
  /** Shown in the home (default true). Hidden catalogs are still reachable from collections. */
  home?: boolean;
  source: SourceDef;
  shuffle?: 'daily' | 'weekly';
  /** "For you" rows: hours the row keeps the same titles (6, 12, 72 or 168; a day if missing). */
  refreshHours?: number;
  hideUnreleased?: boolean;
  /** Home row: leave out titles already among the first ones of the home rows above it (same type). */
  dedupe?: boolean;
  posterShape?: 'poster' | 'landscape' | 'square';
}

export interface Profile {
  name: string;
  /** TMDB language, e.g. it-IT. */
  language: string;
  /** Country for watch providers and release dates, e.g. IT. */
  region: string;
  catalogs: CatalogDef[];
  /** Nuvio collections, exported as-is with the addon ID replaced. */
  collections?: NuvioCollection[];
  /** Search catalogs (default: enabled, with a separate anime search). */
  search?: { enabled?: boolean; anime?: boolean };
  /** Details pages (meta resource). Default on; false leaves them to the client's other addons. */
  meta?: boolean;
  /** Where series episodes come from (default TMDB; TVDB needs a key, and falls back to TMDB). */
  episodes?: 'tmdb' | 'tvdb';
  /** Nuvio app settings written by "Send to Nuvio"; a missing field leaves the app's own. */
  nuvio?: NuvioApp;
}

/** Nuvio app settings MyShelf can set. TV only, except `cleanNames` (TV and phone). */
export interface NuvioApp {
  /** Row names without the type ("Movie") and the addon name. */
  cleanNames?: boolean;
  /** Details from the addons (MyShelf) rather than Nuvio's own. */
  addonMeta?: boolean;
  /** Rows in the addons' order (the catalogs' order in the manifest). */
  addonOrder?: boolean;
  /** Rows shown in the hero at the top of the home, as "<type>:<id>". */
  hero?: string[];
}

export interface NuvioCatalogSource { addonId: string; type: string; catalogId: string; genre: string | null }
export interface NuvioFolder { id: string; title: string; catalogSources: NuvioCatalogSource[]; [k: string]: unknown }
export interface NuvioCollection {
  id: string;
  title: string;
  folders: NuvioFolder[];
  /** Place in the home: number of home rows above it (none: after the last row). MyShelf's own, not sent to Nuvio. */
  homePosition?: number;
  [k: string]: unknown;
}

export interface Ctx {
  language: string;
  region: string;
  genre?: string;
  search?: string;
  /** Nuvio profile reading the addon (src/foryou/viewers.ts): its "For you" rows. */
  viewer?: string;
}
