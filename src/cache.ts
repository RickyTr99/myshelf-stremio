// Two cache primitives on top of SQLite:
// - cached(): value with a TTL; when refreshing fails, the stale value is returned ("never an empty home").
// - concurrent calls for the same key share one refresh.
import { AsyncLocalStorage } from 'node:async_hooks';
import { getDb } from './db.ts';
import { log } from './log.ts';

interface Row { value: string; updated_at: number }

export function cacheGet<T>(key: string): { value: T; age: number } | undefined {
  const row = getDb().prepare('SELECT value, updated_at FROM cache WHERE key = ?').get(key) as Row | undefined;
  if (!row) return undefined;
  return { value: JSON.parse(row.value) as T, age: (Date.now() - row.updated_at) / 1000 };
}

export function cacheSet(key: string, value: unknown): void {
  getDb()
    .prepare('INSERT INTO cache (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), Date.now());
}

export function cacheDelete(prefix: string): number {
  return getDb().prepare('DELETE FROM cache WHERE key LIKE ?').run(prefix.replace(/[%_]/g, '\\$&') + '%').changes;
}

/** Drop entries not refreshed for `days`, except the "last good" catalog responses. */
/** TMDB's terms allow caching its data for at most 6 months: nothing is kept longer, not even a last good answer. */
export const MAX_KEEP_DAYS = 180;

/** Drop entries not refreshed for `days` days; last good answers (lg:) are kept up to MAX_KEEP_DAYS. */
export function cachePrune(days = 30): number {
  const now = Date.now();
  const db = getDb();
  return db.prepare("DELETE FROM cache WHERE updated_at < ? AND key NOT LIKE 'lg:%'").run(now - days * 86400_000).changes
    + db.prepare("DELETE FROM cache WHERE updated_at < ? AND key LIKE 'lg:%'").run(now - MAX_KEEP_DAYS * 86400_000).changes;
}

const inflight = new Map<string, Promise<unknown>>();

export function dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export interface CachedOptions<T> {
  /** Seconds the value is considered fresh. */
  ttl: number;
  /** Return true to refuse storing a value (e.g. an empty list); the stale value is used instead. */
  reject?: (v: T) => boolean;
  /** Serve a stale value immediately and refresh in background while age < ttl * swr. 0 disables it. */
  swr?: number;
}

export class RejectedValue extends Error {}

// Forced refresh ("refresh now" in the editor): inside forceRefresh(), keys accepted by the predicate are treated as
// expired, so their sources are asked again. Failures still fall back to the stored value.
const forcing = new AsyncLocalStorage<(key: string) => boolean>();

export function forceRefresh<T>(which: (key: string) => boolean, fn: () => Promise<T>): Promise<T> {
  return forcing.run(which, fn);
}

// Stale answers inside trackStale(): which cached values were served because their refresh failed.
const staleScope = new AsyncLocalStorage<string[]>();

/** Run `fn` outside forceRefresh() and trackStale(): work done for another key must not inherit their scope. */
export function outsideScopes<T>(fn: () => T): T {
  return forcing.exit(() => staleScope.exit(fn));
}

export async function trackStale<T>(fn: () => Promise<T>): Promise<{ value: T; stale: string[] }> {
  const notes: string[] = [];
  const value = await staleScope.run(notes, fn);
  return { value, stale: notes };
}

export async function cached<T>(key: string, opts: CachedOptions<T>, fn: () => Promise<T>): Promise<T> {
  const hit = cacheGet<T>(key);
  const forced = forcing.getStore()?.(key) ?? false;
  if (hit && hit.age < opts.ttl && !forced) return hit.value;

  const refresh = () =>
    dedupe(key, async () => {
      const v = await fn();
      if (opts.reject?.(v)) throw new RejectedValue(`rejected value for ${key}`);
      cacheSet(key, v);
      return v;
    });

  if (hit && opts.swr && hit.age < opts.ttl * opts.swr && !forced) {
    refresh().catch((e) => log.warn(`background refresh failed: ${key}`, e));
    return hit.value;
  }
  try {
    return await refresh();
  } catch (e) {
    if (hit) {
      log.warn(`serving stale value: ${key}`, e);
      staleScope.getStore()?.push(e instanceof Error ? e.message : String(e));
      return hit.value;
    }
    throw e;
  }
}
