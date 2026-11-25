// Translations of the texts shown to users (catalog names). One JSON file per language.
import en from './en.json' with { type: 'json' };
import it from './it.json' with { type: 'json' };

type Dict = typeof en;
const DICTS: Record<string, Dict> = { en, it };

export function dict(language: string): Dict {
  return DICTS[language.slice(0, 2).toLowerCase()] ?? en;
}

/** Look up "section.key" and fill "{x}". Falls back to English, then to the key itself. */
export function t(language: string, key: string, x?: string): string {
  const [section, name] = key.split('.') as [keyof Dict, string];
  const pick = (d: Dict) => (d[section] as Record<string, string> | undefined)?.[name];
  const s = pick(dict(language)) ?? pick(en) ?? name;
  return x === undefined ? s : s.replace('{x}', x);
}
