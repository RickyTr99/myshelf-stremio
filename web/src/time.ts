// "2 min ago", "3 h ago"… in the interface language, for timestamps in milliseconds.
import type { Lang } from './i18n';

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

export function ago(at: number, lang: Lang, now = Date.now()): string {
  const diff = at - now;
  // Numbers always ("2 days ago", not "the day before yesterday"); under a minute "now", not "this minute".
  const fmt = new Intl.RelativeTimeFormat(lang, { numeric: 'always', style: 'short' });
  for (const [unit, ms] of UNITS) {
    if (Math.abs(diff) >= ms) return fmt.format(Math.round(diff / ms), unit);
  }
  return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(0, 'second');
}

/** Client name from a User-Agent: what the status page shows instead of the raw string. */
export function clientName(ua?: string): string | undefined {
  if (!ua) return undefined;
  if (/nuvio/i.test(ua)) return 'Nuvio';
  if (/stremio/i.test(ua)) return 'Stremio';
  if (/okhttp/i.test(ua)) return 'Android';
  if (/mozilla/i.test(ua)) return 'Browser';
  return ua.split(/[\s/]/)[0];
}
