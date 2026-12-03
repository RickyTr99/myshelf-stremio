// The last answer of the pages' GET requests, kept while the editor is open: a page or section shown again appears at
// once with what it had, and the fresh answer replaces it when it arrives. The main ones are loaded in the background
// when the app opens (prefetchApp), so even the first visit has them.
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

const store = new Map<string, unknown>();

export function peek<T>(path: string): T | undefined {
  return store.get(path) as T | undefined;
}

const MAX = 300; // searches and titles add up: the oldest go first

export function remember<T>(path: string, value: T): void {
  store.delete(path);
  store.set(path, value);
  if (store.size > MAX) store.delete(store.keys().next().value!);
}

/** GET `path` (null: nothing), shown from the last answer while the new one loads. `set` keeps local changes too. */
export function useRemembered<T>(path: string | null): { data: T | null; error: boolean; set: (v: T) => void; reload: () => void } {
  const [data, setData] = useState<T | null>(() => (path ? peek<T>(path) ?? null : null));
  const [error, setError] = useState(false);
  const reload = useCallback(() => {
    if (!path) return;
    setError(false);
    api<T>(path)
      .then((v) => {
        remember(path, v);
        setData(v);
      })
      .catch(() => setError(true));
  }, [path]);
  useEffect(reload, [reload]);
  const set = useCallback((v: T) => {
    if (path) remember(path, v);
    setData(v);
  }, [path]);
  return { data, error, set, reload };
}

/** Load `path` in the background if it isn't remembered yet (sections not open yet). */
export function prefetch(path: string): void {
  if (store.has(path)) return;
  api(path).then((v) => {
    if (!store.has(path)) remember(path, v);
  }).catch(() => {});
}

/** What the pages read first, for the current profile: loaded once in the background. */
export function prefetchApp(slug: string | undefined): void {
  for (const path of ['/status', '/keys', '/mcp']) prefetch(path);
  if (!slug) return;
  for (const path of ['', '/rows/status', '/builtins', '/covers', '?only=profile']) prefetch(`/profiles/${slug}${path}`);
}

/** Log out: nothing of the session stays in memory. */
export function forgetAll(): void {
  store.clear();
}
