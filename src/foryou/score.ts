// "For you" scoring (pure): seeds from the watch history, candidates from TMDB recommendations and similar titles.
import type { WatchHistory } from '../nuvio.ts';
import type { Kind } from '../types.ts';

/** Seeds per type: the most weighted titles watched lately. */
export const SEEDS_PER_TYPE = 20;
/** A seed's weight halves every HALF_LIFE_DAYS days since it was last watched. */
const HALF_LIFE_DAYS = 60;
/** A film stopped before this share does not count (abandoned or just tried). */
const MIN_PROGRESS = 0.25;
/** Below this many votes a title is too obscure to suggest. */
const MIN_VOTES = 20;

export interface Seed { id: string; type: Kind; weight: number; at: number }

const kindOf = (t: string): Kind | undefined => (t === 'movie' ? 'movie' : t === 'series' || t === 'tv' ? 'series' : undefined);

/**
 * Titles that tell what the viewer likes: films watched (or mostly watched), series counted once and weighted by how
 * many episodes were watched; everything fades with time.
 */
export function pickSeeds(h: WatchHistory, now = Date.now(), perType = SEEDS_PER_TYPE): Seed[] {
  const by = new Map<string, { type: Kind; done: number; episodes: Set<string>; at: number }>();
  const entry = (id: string, type: Kind) => {
    let e = by.get(id);
    if (!e) by.set(id, (e = { type, done: 0, episodes: new Set(), at: 0 }));
    return e;
  };
  for (const w of h.watched) {
    const type = kindOf(w.type);
    if (!type) continue;
    const e = entry(w.id, type);
    e.at = Math.max(e.at, w.at);
    if (type === 'movie') e.done = 1;
    else e.episodes.add(`${w.season ?? 0}:${w.episode ?? 0}`);
  }
  for (const p of h.progress) {
    const type = kindOf(p.type);
    if (!type || p.duration <= 0) continue;
    const share = p.position / p.duration;
    if (share < MIN_PROGRESS && !(type === 'series' && by.has(p.id))) continue;
    const e = entry(p.id, type);
    e.at = Math.max(e.at, p.at);
    if (type === 'movie') e.done = Math.max(e.done, share >= 0.9 ? 1 : share);
    else if (share >= 0.5) e.episodes.add(`p:${p.at}`);
  }
  const seeds: Seed[] = [];
  for (const [id, e] of by) {
    const completion = e.type === 'movie' ? e.done : Math.min(1, 0.4 + 0.12 * e.episodes.size);
    if (completion <= 0) continue;
    const days = Math.max(0, (now - e.at) / 86400_000);
    seeds.push({ id, type: e.type, weight: completion * 0.5 ** (days / HALF_LIFE_DAYS), at: e.at });
  }
  seeds.sort((a, b) => b.weight - a.weight || b.at - a.at);
  return (['movie', 'series'] as const).flatMap((t) => seeds.filter((s) => s.type === t).slice(0, perType));
}

/** A TMDB list result (recommendations, similar). */
export interface TmdbHit { id: number; vote_count?: number; vote_average?: number; release_date?: string; first_air_date?: string; adult?: boolean }

export interface SeedLists { tmdb: number; weight: number; recommendations: TmdbHit[]; similar: TmdbHit[] }

export interface Pick { tmdb: number; score: number; /** The seed that contributed most. */ because: number }

/** Very well-known titles weigh less: the viewer has likely heard of them already. */
export function fameFactor(votes = 0): number {
  return 1 / (1 + Math.max(0, Math.log10(votes + 1) - 3.5) * 0.6);
}

/** Old titles and poorly rated ones weigh less (TMDB's recommendations for little-known films are noisy). */
export function qualityFactor(h: TmdbHit, today: string): number {
  const years = Number(today.slice(0, 4)) - Number((h.release_date || h.first_air_date || today).slice(0, 4));
  const age = years > 30 ? 0.5 : years > 15 ? 0.7 : 1;
  const rating = h.vote_average == null ? 1 : h.vote_average < 5.5 ? 0.5 : h.vote_average < 6.5 ? 0.8 : 1;
  return age * rating;
}

/**
 * Candidates scored by the seeds that suggest them (earlier positions count more; TMDB's "similar" titles, matched
 * on genres and keywords, are much noisier than its recommendations: only for seeds with few of those), minus the
 * excluded ones (watched, saved, the seeds), unreleased and obscure titles. The order is then spread out: each
 * further title suggested mainly by the same seed weighs a bit less, so one series does not fill the row.
 */
export function scoreCandidates(lists: SeedLists[], exclude: Set<number>, today: string, max = 100): Pick[] {
  const acc = new Map<number, { score: number; top: number; because: number }>();
  const add = (seed: SeedLists, hits: TmdbHit[], weight: number) => {
    hits.forEach((h, rank) => {
      if (exclude.has(h.id) || h.adult || (h.vote_count ?? 0) < MIN_VOTES) return;
      const date = h.release_date || h.first_air_date;
      if (!date || date > today) return;
      const part = seed.weight * weight * (1 - rank / 40) * fameFactor(h.vote_count) * qualityFactor(h, today);
      const a = acc.get(h.id) ?? { score: 0, top: 0, because: seed.tmdb };
      a.score += part;
      if (part > a.top) Object.assign(a, { top: part, because: seed.tmdb });
      acc.set(h.id, a);
    });
  };
  for (const s of lists) {
    add(s, s.recommendations, 1);
    if (s.recommendations.length < 10) add(s, s.similar, 0.3);
  }
  const pool = [...acc].map(([tmdb, a]) => ({ tmdb, score: a.score, because: a.because }));
  const out: Pick[] = [];
  const used = new Map<number, number>();
  while (pool.length && out.length < max) {
    let best = 0;
    let bestScore = -1;
    pool.forEach((c, i) => {
      const s = c.score * 0.85 ** (used.get(c.because) ?? 0);
      if (s > bestScore || (s === bestScore && c.tmdb < pool[best]!.tmdb)) [best, bestScore] = [i, s];
    });
    const [c] = pool.splice(best, 1);
    used.set(c!.because, (used.get(c!.because) ?? 0) + 1);
    out.push(c!);
  }
  return out;
}
