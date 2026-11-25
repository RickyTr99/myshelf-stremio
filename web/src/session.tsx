// Session state: is the editor enabled, is the user signed in. Login and logout go through here.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onUnauthorized } from './api';

interface Session {
  ready: boolean;
  enabled: boolean;
  authenticated: boolean;
  login: (password: string) => Promise<void>;
  logout: () => Promise<void>;
}
const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState({ ready: false, enabled: true, authenticated: false });

  useEffect(() => {
    api<{ enabled: boolean; authenticated: boolean }>('/session')
      .then((s) => setState({ ready: true, ...s }))
      .catch(() => setState({ ready: true, enabled: true, authenticated: false }));
    return onUnauthorized(() => setState((s) => ({ ...s, authenticated: false })));
  }, []);

  const login = useCallback(async (password: string) => {
    await api('/login', { method: 'POST', body: { password } });
    setState((s) => ({ ...s, authenticated: true }));
  }, []);
  const logout = useCallback(async () => {
    await api('/logout', { method: 'POST', body: {} }).catch(() => {});
    setState((s) => ({ ...s, authenticated: false }));
  }, []);

  const value = useMemo(() => ({ ...state, login, logout }), [state, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}
