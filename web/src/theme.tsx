// Light/dark theme: follows the system until the user picks one, then remembers it.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

const KEY = 'myshelf.theme';
const BG = { light: '#f2f0ed', dark: '#0c0a09' };

function initial(): boolean {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'dark' || saved === 'light') return saved === 'dark';
  } catch {
    /* storage blocked */
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

interface Theme { isDark: boolean; toggle: () => void }
const Ctx = createContext<Theme | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [isDark, setIsDark] = useState(initial);
  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    // Otherwise the iOS status bar and the Android system bar keep the other theme's color.
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? BG.dark : BG.light);
  }, [isDark]);
  const value = useMemo(
    () => ({
      isDark,
      toggle: () =>
        setIsDark((d) => {
          try {
            localStorage.setItem(KEY, d ? 'light' : 'dark');
          } catch {
            /* not remembered */
          }
          return !d;
        }),
    }),
    [isDark],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): Theme {
  const c = useContext(Ctx);
  if (!c) throw new Error('useTheme outside ThemeProvider');
  return c;
}
