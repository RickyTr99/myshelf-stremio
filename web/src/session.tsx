// Session state: does the server still need its first account (setup), is the user signed in, as whom.
// Setup, login and logout go through here.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onUnauthorized } from './api';
import { forgetNuvioCache } from './components/Nuvio';
import { forgetAll } from './memo';

interface Session {
  ready: boolean;
  /** No account yet: the setup wizard creates it. */
  setup: boolean;
  authenticated: boolean;
  username: string;
  createAccount: (code: string, username: string, password: string) => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setUsername: (username: string) => void;
}
const Ctx = createContext<Session | null>(null);

interface State { ready: boolean; setup: boolean; authenticated: boolean; username: string }

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ ready: false, setup: false, authenticated: false, username: '' });

  useEffect(() => {
    api<{ setup: boolean; authenticated: boolean; username?: string }>('/session')
      .then((s) => setState({ ready: true, setup: s.setup, authenticated: s.authenticated, username: s.username ?? '' }))
      .catch(() => setState((s) => ({ ...s, ready: true })));
    return onUnauthorized(() => setState((s) => ({ ...s, authenticated: false })));
  }, []);

  const createAccount = useCallback(async (code: string, username: string, password: string) => {
    await api('/setup', { method: 'POST', body: { code, username, password } });
    setState((s) => ({ ...s, setup: false, authenticated: true, username }));
  }, []);
  const login = useCallback(async (username: string, password: string) => {
    await api('/login', { method: 'POST', body: { username, password } });
    setState((s) => ({ ...s, authenticated: true, username }));
  }, []);
  const logout = useCallback(async () => {
    await api('/logout', { method: 'POST', body: {} }).catch(() => {});
    forgetNuvioCache();
    forgetAll();
    setState((s) => ({ ...s, authenticated: false }));
  }, []);
  const setUsername = useCallback((username: string) => setState((s) => ({ ...s, username })), []);

  const value = useMemo(
    () => ({ ...state, createAccount, login, logout, setUsername }),
    [state, createAccount, login, logout, setUsername],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): Session {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}
