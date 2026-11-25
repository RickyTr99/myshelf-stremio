// IMDb episode numbering. Stream addons look episodes up as tt…:season:episode in IMDb's numbering, which can differ
// from TMDB's or TVDB's (Lupin: TMDB season 1 holds IMDb seasons 1 and 2). The shown seasons stay ours; only the
// video IDs use IMDb's numbers. Cinemeta (Stremio's public metadata service, no key) serves that numbering.
import { fetchJsonCached } from '../http.ts';
import { log } from '../log.ts';

/** An episode for pairing; `en` is the English title (Cinemeta's are English), used for specials. */
export interface Numbered { season: number; episode: number; date?: string; en?: string }

interface CinemetaMeta { meta?: { videos?: { season?: number; episode?: number; released?: string; name?: string }[] } | null }

/** Every episode (specials too) in IMDb's numbering; empty when unknown or unavailable. Cached for 12 hours. */
export async function imdbEpisodes(imdbId: string): Promise<Numbered[]> {
  try {
    const r = await fetchJsonCached<CinemetaMeta>(`cinemeta:${imdbId}`, 12 * 3600,
      `https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`, { label: 'Cinemeta', timeoutMs: 8000 });
    return (r.meta?.videos ?? [])
      .filter((v) => Number.isInteger(v.season) && Number.isInteger(v.episode) && v.season! >= 0)
      .map((v) => ({ season: v.season!, episode: v.episode!, date: v.released || undefined, en: v.name || undefined }));
  } catch (e) {
    log.warn(`IMDb numbering of ${imdbId} unavailable`, e);
    return [];
  }
}

/** Pairs regular episodes (alignEpisodes) and specials (alignSpecials). */
export function alignAll<T extends Numbered>(ours: T[], imdb: Numbered[]): Map<T, Numbered> {
  const out = alignEpisodes(ours, imdb);
  for (const [a, b] of alignSpecials(ours, imdb)) out.set(a, b);
  return out;
}

const order = (a: Numbered, b: Numbered) => a.season - b.season || a.episode - b.episode;
const dayOf = (d?: string) => (d && !Number.isNaN(Date.parse(d)) ? Math.floor(Date.parse(d) / 86400_000) : undefined);

/**
 * Pairs our regular episodes with IMDb's, in order, skipping on either side an episode whose air date has no
 * counterpart within a few days (undated episodes pair in order). Unpaired episodes are left out.
 */
export function alignEpisodes<T extends Numbered>(ours: T[], imdb: Numbered[]): Map<T, Numbered> {
  const a = ours.filter((e) => e.season > 0).sort(order);
  const b = imdb.filter((e) => e.season > 0).sort(order);
  const out = new Map<T, Numbered>();
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const da = dayOf(a[i].date);
    const db = dayOf(b[j].date);
    if (da !== undefined && db !== undefined && Math.abs(da - db) > 3) {
      if (da < db) i++;
      else j++;
      continue;
    }
    out.set(a[i++], b[j++]);
  }
  return out;
}

/** Lowercase letters and digits only, no accents, no leading article: "The Attack of the Graske" → "attackofthegraske". */
const norm = (s?: string) =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^a-z0-9]/g, '');

/**
 * Pairs specials (season 0), whose lists and order differ a lot between sources (Game of Thrones: 300 on TMDB, 55 on
 * IMDb). Only safe pairs: the same English title (one side's title containing the other's counts, from 8
 * characters), then the same air date when that day has exactly one unpaired special on each side.
 */
export function alignSpecials<T extends Numbered>(ours: T[], imdb: Numbered[]): Map<T, Numbered> {
  const a = ours.filter((e) => e.season === 0);
  const b = imdb.filter((e) => e.season === 0);
  const out = new Map<T, Numbered>();
  const used = new Set<Numbered>();
  const same = (x: string, y: string) => x === y || (Math.min(x.length, y.length) >= 8 && (x.includes(y) || y.includes(x)));
  for (const e of a) {
    const n = norm(e.en);
    if (!n) continue;
    const hits = b.filter((x) => !used.has(x) && norm(x.en) && same(n, norm(x.en)));
    // Several matches: the exact title wins, otherwise the same day; still ambiguous → left out.
    const pick = hits.length === 1 ? hits[0]
      : hits.filter((x) => norm(x.en) === n).length === 1 ? hits.find((x) => norm(x.en) === n)
      : hits.filter((x) => dayOf(x.date) !== undefined && dayOf(x.date) === dayOf(e.date)).length === 1
        ? hits.find((x) => dayOf(x.date) === dayOf(e.date)) : undefined;
    if (pick) {
      out.set(e, pick);
      used.add(pick);
    }
  }
  const byDay = <X extends Numbered>(list: X[]) => {
    const m = new Map<number, X[]>();
    for (const x of list) {
      const d = dayOf(x.date);
      if (d !== undefined) m.set(d, [...(m.get(d) ?? []), x]);
    }
    return m;
  };
  const theirs = byDay(b.filter((x) => !used.has(x)));
  for (const [d, list] of byDay(a.filter((e) => !out.has(e)))) {
    const other = theirs.get(d);
    if (list.length === 1 && other?.length === 1) out.set(list[0], other[0]);
  }
  return out;
}
