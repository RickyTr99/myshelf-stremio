// Calls to the MyShelf API (same origin, session cookie). A 401 means the session expired: the app shows the login.

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const listeners = new Set<() => void>();
/** Called when any request finds the session expired. */
export function onUnauthorized(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? 'GET',
    credentials: 'same-origin',
    headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  // A body cut off (the connection dropped, e.g. the phone coming back from another app) is an error, never an empty answer.
  let data: { error?: string };
  try {
    data = (await res.json()) as { error?: string };
  } catch {
    if (res.ok) throw new ApiError(0, 'bad response');
    data = {};
  }
  if (!res.ok) {
    // A wrong password at login, or when changing the account, is not an expired session.
    if (res.status === 401 && !path.startsWith('/login') && !path.startsWith('/account')) listeners.forEach((fn) => fn());
    throw new ApiError(res.status, data.error ?? res.statusText);
  }
  return data as T;
}

// Shapes returned by the server (src/ui/api.ts).
export type Kind = 'movie' | 'series';

export interface ProfileSummary { slug: string; name: string; catalogs: number; collections: number; installUrl: string; updatedAt: number }

export interface Row { id: string; type: Kind; name: string; kind: string; available: boolean; reason?: string; usedIn?: string[] }

export interface CatalogDef { id: string; type: Kind; name: string; home?: boolean; source: { kind: string; [k: string]: unknown }; [k: string]: unknown }

export interface Profile { name: string; language: string; region: string; catalogs: CatalogDef[]; collections?: Collection[]; meta?: boolean; episodes?: 'tmdb' | 'tvdb'; search?: { enabled?: boolean; anime?: boolean }; nuvio?: NuvioApp; [k: string]: unknown }

/** Nuvio app settings written by Send to Nuvio; a missing field leaves the app's own. */
export interface NuvioApp { cleanNames?: boolean; addonMeta?: boolean; addonOrder?: boolean; hero?: string[] }

// Nuvio collections, as Nuvio reads them (enum values from Nuvio's models). Unknown fields are kept as they are.
export type TileShape = 'POSTER' | 'LANDSCAPE' | 'SQUARE';
export type ViewMode = 'TABBED_GRID' | 'ROWS' | 'FOLLOW_LAYOUT';
export interface CatalogSource { addonId: string; type: Kind; catalogId: string; genre: string | null }
export interface Folder {
  id: string;
  title: string;
  tileShape?: TileShape;
  hideTitle?: boolean;
  coverImageUrl?: string | null;
  customCoverImageUrl?: string | null;
  coverEmoji?: string | null;
  catalogSources: CatalogSource[];
  [k: string]: unknown;
}
export interface Collection {
  id: string;
  title: string;
  pinToTop?: boolean;
  /** Place in the home: number of home rows above it (none: after the last row). */
  homePosition?: number;
  showAllTab?: boolean;
  focusGlowEnabled?: boolean;
  viewMode?: ViewMode;
  backdropImageUrl?: string | null;
  folders: Folder[];
  [k: string]: unknown;
}

export interface ProfileDetail {
  slug: string;
  updatedAt: number;
  installUrl: string;
  collectionsUrl: string;
  profile: Profile;
  rows: Row[];
  /** Last download of collections.json; current: nothing changed since. Null: never downloaded. */
  collectionsSync: { at: number; current: boolean } | null;
  client: { seen: Partial<Record<RequestKind, { at: number; ua?: string }>>; counts: Record<RequestKind, number> };
}

export interface PreviewItem { id: string; name: string; poster?: string; year?: string }

export type Family = 'foryou' | 'tmdb' | 'trakt' | 'anime' | 'genre' | 'studio' | 'franchise' | 'network' | 'service' | 'chart';

export interface BuiltinEntry { id: string; type: Kind; name: string; family: Family; kind: string }

export interface Builtins { catalogs: BuiltinEntry[]; services: { key: string; label: string }[] }

// Status page and row health (GET /api/status, /api/profiles/:slug/rows/status).
export type SourceName = 'tmdb' | 'trakt' | 'mdblist' | 'tvdb' | 'anilist' | 'arm' | 'kitsu' | 'animelists' | 'imdb';
export interface SourceState { ok: number; errors: number; lastOk?: number; lastError?: number; lastMessage?: string; quota?: { limit: number; remaining: number; at: number } }
export interface Failure { at: number; message: string; stale: boolean }
export interface LastGood { count: number; at: number }
export type RequestKind = 'manifest' | 'catalog' | 'meta';
export interface ProfileStatus {
  slug: string;
  name: string;
  meta: boolean;
  seen: Partial<Record<RequestKind, { at: number; ua?: string }>>;
  counts: Record<RequestKind, number>;
  failing: Array<{ id: string; type: Kind; name: string; home: boolean; failure: Failure; lastGood?: LastGood }>;
  unavailable: number;
}
export interface ServerStatus {
  version: string;
  startedAt: number;
  keys: { tmdb: boolean; trakt: boolean; mdblist: boolean; tvdb: boolean };
  sources: Partial<Record<SourceName, SourceState>>;
  animeList: { entries: number; loadedAt: number; fileAt: number | null };
  /** What AI clients did over MCP (only with AI access on). */
  ai?: AiAction[];
  profiles: ProfileStatus[];
  /** Nuvio profiles with their own addon URL ("For you" rows). */
  viewers?: ViewerStatus[];
}
export interface ViewerStatus {
  id: string; account: string; email?: string; profile: number; name?: string; seenAt?: number; at?: number;
  watched?: number; seeds?: number; library?: number;
  picks?: { movie: number; series: number }; because?: { movie: number; series: number };
  error?: { at: number; error: string }; queued: boolean;
}
export interface AiAction { at: number; client: string; tool: string; profile?: string; ok: boolean; error?: string }
export interface RowStatus { type: Kind; id: string; lastGood: LastGood | null; failure: Failure | null }

// Details page (GET /api/profiles/:slug/meta/:type/:id), as the client receives it.
export interface Person { name: string; character?: string; photo?: string | null; tmdbId: number }
export interface MetaVideo { id: string; title: string; season: number; episode: number; released?: string; overview?: string; thumbnail?: string; runtime?: string }
export interface FullMeta {
  id: string;
  type: string;
  name: string;
  description?: string;
  poster?: string;
  background?: string;
  logo?: string;
  genres?: string[];
  releaseInfo?: string;
  status?: string;
  runtime?: string;
  imdbRating?: string;
  country?: string;
  director?: string[];
  writer?: string[];
  trailers?: Array<{ ytId: string; name: string; lang: string }>;
  app_extras?: { cast?: Person[]; directors?: Person[]; writers?: Person[]; certification?: string; seasonPosters?: Record<string, string> };
  behaviorHints?: { defaultVideoId?: string; hasScheduledVideos?: boolean };
  videos?: MetaVideo[];
}
export interface FindResult { type: Kind; id: string; name: string; year?: string; poster?: string }
export interface FindRow { name: string; type: Kind; items: FindResult[] }
