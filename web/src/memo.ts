// The last answer of a few settings requests, kept while the editor is open: a section shown again appears at once
// with what it had, and the fresh answer replaces it when it arrives.
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

const store = new Map<string, unknown>();

export function peek<T>(path: string): T | undefined {
  return store.get(path) as T | undefined;
}

export function remember<T>(path: string, value: T): void {
  store.set(path, value);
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
    if (!store.has(path)) store.set(path, v);
  }).catch(() => {});
}
