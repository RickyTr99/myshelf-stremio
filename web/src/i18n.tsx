// Interface texts: one JSON file per language, `t("section.key", { x })`. No text is written in components.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import en from './locales/en.json';
import it from './locales/it.json';

export type Lang = 'it' | 'en';
const DICTS: Record<Lang, typeof en> = { it, en };
const KEY = 'myshelf.lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'it' || saved === 'en') return saved;
  } catch {
    /* storage blocked: follow the browser */
  }
  return navigator.language?.toLowerCase().startsWith('it') ? 'it' : 'en';
}

function lookup(d: typeof en, key: string): string | undefined {
  const [section, name] = key.split('.');
  return (d as Record<string, Record<string, string>>)[section!]?.[name!];
}

export type T = (key: string, vars?: Record<string, string | number>) => string;

interface I18n { lang: Lang; setLang: (l: Lang) => void; t: T }
const Ctx = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initial);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(KEY, l);
    } catch {
      /* not remembered: fine */
    }
  }, []);
  const t = useCallback<T>(
    (key, vars) => {
      let s = lookup(DICTS[lang], key) ?? lookup(en, key) ?? key;
      for (const [k, v] of Object.entries(vars ?? {})) s = s.replaceAll(`{${k}}`, String(v));
      return s;
    },
    [lang],
  );
  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18n {
  const c = useContext(Ctx);
  if (!c) throw new Error('useI18n outside I18nProvider');
  return c;
}

/** Why a catalog is off, as the server says it ("unknown catalog", "TRAKT_CLIENT_ID missing"…). */
export function reasonText(t: T, reason: string): string {
  const m = /^(\w+) missing$/.exec(reason);
  if (m) return t('reason.missing', { x: m[1]! });
  const s = t(`reason.${reason}`);
  return s.startsWith('reason.') ? reason : s;
}
