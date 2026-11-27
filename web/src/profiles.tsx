// The profiles on this server and the one being edited (remembered per browser).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, type ProfileSummary } from './api';

const KEY = 'myshelf.profile';

interface Profiles {
  list: ProfileSummary[] | null;
  error: boolean;
  current: ProfileSummary | null;
  select: (slug: string) => void;
  reload: () => void;
}
const Ctx = createContext<Profiles | null>(null);

function remembered(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Make `slug` the profile the editor opens (the setup wizard, before the provider is mounted). */
export function rememberProfile(slug: string): void {
  try {
    localStorage.setItem(KEY, slug);
  } catch {
    /* not remembered */
  }
}

export function ProfilesProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<ProfileSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [slug, setSlug] = useState<string | null>(remembered);

  const reload = useCallback(() => {
    setError(false);
    api<ProfileSummary[]>('/profiles')
      .then(setList)
      .catch(() => setError(true));
  }, []);
  useEffect(reload, [reload]);

  const select = useCallback((s: string) => {
    setSlug(s);
    rememberProfile(s);
  }, []);

  const current = list?.find((p) => p.slug === slug) ?? list?.[0] ?? null;
  const value = useMemo(() => ({ list, error, current, select, reload }), [list, error, current, select, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useProfiles(): Profiles {
  const c = useContext(Ctx);
  if (!c) throw new Error('useProfiles outside ProfilesProvider');
  return c;
}
