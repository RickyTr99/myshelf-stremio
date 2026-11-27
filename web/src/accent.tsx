// Accent color, picked in Settings and remembered in this browser: a hue (and a chroma scale) for the accent ladder
// defined in index.css. Ember unless the user picked another one.
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

const KEY = 'myshelf.accent';

/** Hue in OKLCH; `c` scales the chroma for hues that leave the sRGB gamut sooner at the same lightness. */
export const ACCENTS = {
  ember: { h: 40, c: 1 },
  rose: { h: 8, c: 1 },
  violet: { h: 295, c: 1 },
  blue: { h: 258, c: 1 },
  teal: { h: 195, c: 0.72 },
  green: { h: 148, c: 0.9 },
} as const;
export type Accent = keyof typeof ACCENTS;

function apply(a: Accent) {
  const s = document.documentElement.style;
  s.setProperty('--accent-h', String(ACCENTS[a].h));
  s.setProperty('--accent-c', String(ACCENTS[a].c));
}

function initial(): Accent {
  let a: Accent = 'ember';
  try {
    const saved = localStorage.getItem(KEY);
    if (saved && saved in ACCENTS) a = saved as Accent;
  } catch {
    /* storage blocked */
  }
  apply(a); // before the first paint, no flash of the default
  return a;
}

interface AccentCtx { accent: Accent; setAccent: (a: Accent) => void }
const Ctx = createContext<AccentCtx | null>(null);

export function AccentProvider({ children }: { children: ReactNode }) {
  const [accent, set] = useState(initial);
  const value = useMemo(
    () => ({
      accent,
      setAccent: (a: Accent) => {
        apply(a);
        set(a);
        try {
          localStorage.setItem(KEY, a);
        } catch {
          /* not remembered */
        }
      },
    }),
    [accent],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAccent(): AccentCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAccent outside AccentProvider');
  return c;
}
