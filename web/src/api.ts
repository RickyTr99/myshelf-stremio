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
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/login')) listeners.forEach((fn) => fn());
    throw new ApiError(res.status, data.error ?? res.statusText);
  }
  return data as T;
}

// Shapes returned by the server (src/ui/api.ts).
export type Kind = 'movie' | 'series';

export interface ProfileSummary { slug: string; name: string; catalogs: number; collections: number; installUrl: string; updatedAt: number }

export interface Row { id: string; type: Kind; name: string; kind: string; available: boolean; reason?: string }

export interface CatalogDef { id: string; type: Kind; name: string; home?: boolean; source: { kind: string; [k: string]: unknown }; [k: string]: unknown }

export interface Profile { name: string; language: string; region: string; catalogs: CatalogDef[]; collections?: Collection[]; meta?: boolean; episodes?: 'tmdb' | 'tvdb'; [k: string]: unknown }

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
}

export interface PreviewItem { id: string; name: string; poster?: string; year?: string }

export type Family = 'tmdb' | 'trakt' | 'anime' | 'genre' | 'studio' | 'franchise' | 'network' | 'service' | 'chart';

export interface BuiltinEntry { id: string; type: Kind; name: string; family: Family; kind: string }

export interface Builtins { catalogs: BuiltinEntry[]; services: { key: string; label: string }[] }
