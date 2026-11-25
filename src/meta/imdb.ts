// IMDb episode numbering. Stream addons look episodes up as tt…:season:episode in IMDb's numbering, which can differ
// from TMDB's or TVDB's (Lupin: TMDB season 1 holds IMDb seasons 1 and 2). The shown seasons stay ours; only the
// video IDs use IMDb's numbers. Cinemeta (Stremio's public metadata service, no key) serves that numbering.
import { fetchJsonCached } from '../http.ts';
import { log } from '../log.ts';

export interface Numbered { season: number; episode: number; date?: string }

interface CinemetaMeta { meta?: { videos?: { season?: number; episode?: number; released?: string }[] } | null }

/** Regular episodes (season ≥ 1) in IMDb's numbering; empty when unknown or unavailable. Cached for 12 hours. */
export async function imdbEpisodes(imdbId: string): Promise<Numbered[]> {
  try {
    const r = await fetchJsonCached<CinemetaMeta>(`cinemeta:${imdbId}`, 12 * 3600,
      `https://v3-cinemeta.strem.io/meta/series/${imdbId}.json`, { label: 'Cinemeta', timeoutMs: 8000 });
    return (r.meta?.videos ?? [])
      .filter((v) => Number.isInteger(v.season) && Number.isInteger(v.episode) && v.season! > 0)
      .map((v) => ({ season: v.season!, episode: v.episode!, date: v.released || undefined }));
  } catch (e) {
    log.warn(`IMDb numbering of ${imdbId} unavailable`, e);
    return [];
  }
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
