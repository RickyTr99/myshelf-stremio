// What the status page shows: how each external source is doing, catalogs whose last refresh failed, API quotas,
// and when a client last used each profile. Sources and failures are kept in memory (since the server started);
// the clients' last requests are also saved in the settings table, so they survive a restart.
import { createHash } from 'node:crypto';
import { getDb, getSetting, setSetting } from './db.ts';

export type SourceName = 'tmdb' | 'trakt' | 'mdblist' | 'tvdb' | 'anilist' | 'arm' | 'kitsu' | 'animelists' | 'flixpatrol';

interface SourceState { ok: number; errors: number; lastOk?: number; lastError?: number; lastMessage?: string; quota?: { limit: number; remaining: number; at: number } }

const sources = new Map<SourceName, SourceState>();
export const startedAt = Date.now();

const HOSTS: Array<[RegExp, SourceName]> = [
  [/(^|\.)themoviedb\.org$/, 'tmdb'],
  [/(^|\.)trakt\.tv$/, 'trakt'],
  [/(^|\.)mdblist\.com$/, 'mdblist'],
  [/(^|\.)thetvdb\.com$/, 'tvdb'],
  [/(^|\.)anilist\.co$/, 'anilist'],
  [/^arm\.haglund\.dev$/, 'arm'],
  [/(^|\.)kitsu\.(io|app)$/, 'kitsu'],
  [/^raw\.githubusercontent\.com$/, 'animelists'],
  [/(^|\.)flixpatrol\.com$/, 'flixpatrol'],
];

export function sourceOf(url: string): SourceName | undefined {
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return undefined;
  }
  return HOSTS.find(([re]) => re.test(host))?.[1];
}

function state(name: SourceName): SourceState {
  let s = sources.get(name);
  if (!s) sources.set(name, (s = { ok: 0, errors: 0 }));
  return s;
}

/** Record the outcome of a request to an external service (by URL). Images and unknown hosts are ignored. */
export function recordRequest(url: string, ok: boolean, message?: string, headers?: Headers): void {
  const name = sourceOf(url);
  if (!name) return;
  const s = state(name);
  if (ok) {
    s.ok++;
    s.lastOk = Date.now();
  } else {
    s.errors++;
    s.lastError = Date.now();
    s.lastMessage = message;
  }
  const limit = Number(headers?.get('x-ratelimit-limit'));
  const remaining = Number(headers?.get('x-ratelimit-remaining'));
  if (limit > 0 && Number.isFinite(remaining)) s.quota = { limit, remaining, at: Date.now() };
}

export function sourcesStatus(): Partial<Record<SourceName, SourceState>> {
  return Object.fromEntries(sources);
}

/** A catalog built from a source's previous answer because asking again failed. */
export class StaleData extends Error {}

// Catalog refresh failures: key "<slug>:<type>:<id>" → last failure (cleared by the next success).
// stale: the row was still built, from old source data; otherwise it failed (served from its last good copy).
const failures = new Map<string, { at: number; message: string; stale: boolean }>();

export function recordCatalog(slug: string, type: string, id: string, error?: unknown): void {
  const key = `${slug}:${type}:${id}`;
  if (!error) failures.delete(key);
  else failures.set(key, { at: Date.now(), message: error instanceof Error ? error.message : String(error), stale: error instanceof StaleData });
}

export const catalogFailure = (slug: string, type: string, id: string) => failures.get(`${slug}:${type}:${id}`);

/** Last good response of a catalog's first page: how many titles and when (persistent). */
export function catalogLastGood(slug: string, type: string, id: string): { count: number; at: number } | undefined {
  const r = getDb().prepare('SELECT value, updated_at FROM cache WHERE key = ?').get(`lg:${slug}:${type}:${id}::0`) as { value: string; updated_at: number } | undefined;
  if (!r) return undefined;
  try {
    return { count: (JSON.parse(r.value) as unknown[]).length, at: r.updated_at };
  } catch {
    return undefined;
  }
}

// Client requests per profile.
export type RequestKind = 'manifest' | 'catalog' | 'meta';
interface ClientState { at: number; ua?: string }
type Seen = Partial<Record<RequestKind, ClientState>>;
const seen = new Map<string, Seen>();
const counts = new Map<string, Record<RequestKind, number>>();
const savedAt = new Map<string, number>();

export function recordClient(slug: string, kind: RequestKind, ua?: string): void {
  const s = clientStatus(slug).seen;
  s[kind] = { at: Date.now(), ua: ua?.slice(0, 120) };
  seen.set(slug, s);
  const c = counts.get(slug) ?? { manifest: 0, catalog: 0, meta: 0 };
  c[kind]++;
  counts.set(slug, c);
  // Saved at most once a minute per profile.
  if (Date.now() - (savedAt.get(slug) ?? 0) > 60_000) {
    savedAt.set(slug, Date.now());
    setSetting(`seen.${slug}`, JSON.stringify(s));
  }
}

export function clientStatus(slug: string): { seen: Seen; counts: Record<RequestKind, number> } {
  let s = seen.get(slug);
  if (!s) {
    try {
      s = JSON.parse(getSetting(`seen.${slug}`) ?? '{}') as Seen;
    } catch {
      s = {};
    }
    seen.set(slug, s);
  }
  return { seen: s, counts: counts.get(slug) ?? { manifest: 0, catalog: 0, meta: 0 } };
}

/** For tests. */
export function resetStatus(): void {
  sources.clear();
  failures.clear();
  seen.clear();
  counts.clear();
  savedAt.clear();
}

// collections.json: what was last handed out, to tell the editor when Nuvio's copy is out of date.
// Compared on the structure (buildCollections), not on cover URLs, which change as covers get drawn.
export function collectionsHash(collections: unknown): string {
  return createHash('sha1').update(JSON.stringify(collections)).digest('hex').slice(0, 16);
}

export function recordCollectionsServed(slug: string, hash: string): void {
  setSetting(`collections.${slug}`, JSON.stringify({ at: Date.now(), hash }));
}

export function collectionsServed(slug: string): { at: number; hash: string } | undefined {
  try {
    const v = getSetting(`collections.${slug}`);
    return v ? (JSON.parse(v) as { at: number; hash: string }) : undefined;
  } catch {
    return undefined;
  }
}
