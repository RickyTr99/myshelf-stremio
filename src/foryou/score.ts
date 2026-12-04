// "For you" scoring (pure): seeds from the watch history, candidates from TMDB recommendations and similar titles.
import type { WatchHistory } from '../nuvio.ts';
import type { Kind } from '../types.ts';
import { isAnime } from '../sources/search.ts';
import { fnv1a, prng } from '../util/random.ts';

/** Seeds per type: the most weighted titles watched lately. */
export const SEEDS_PER_TYPE = 20;
/** A seed's weight halves every HALF_LIFE_DAYS days since it was last watched. */
const HALF_LIFE_DAYS = 60;
/** A film stopped before this share does not count (abandoned or just tried). */
const MIN_PROGRESS = 0.25;
/** Below this many votes a title is too obscure to suggest. */
const MIN_VOTES = 20;
/** Saved titles sampled as seeds, per type and day (a library can be long: a few at a time, different every day). */
export const LIBRARY_SEEDS_PER_TYPE = 8;
/** Saving a title says less than watching it. */
const LIBRARY_WEIGHT = 0.5;
/** Recently saved titles are sampled more often: their chance halves every LIBRARY_HALF_LIFE_DAYS days. */
const LIBRARY_HALF_LIFE_DAYS = 180;

export interface Seed { id: string; type: Kind; weight: number; at: number; from: 'watched' | 'library' }

const kindOf = (t: string): Kind | undefined => (t === 'movie' ? 'movie' : t === 'series' || t === 'tv' ? 'series' : undefined);

/**
 * Titles that tell what the viewer likes: films watched (or mostly watched), series counted once and weighted by how
 * many episodes were watched; everything fades with time. Then a sample of the library (saved, not started), drawn
 * again with each `salt` (one a day), recent saves more likely.
 */
export function pickSeeds(h: WatchHistory, now = Date.now(), salt = '', perType = SEEDS_PER_TYPE): Seed[] {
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
    seeds.push({ id, type: e.type, weight: completion * 0.5 ** (days / HALF_LIFE_DAYS), at: e.at, from: 'watched' });
  }
  seeds.sort((a, b) => b.weight - a.weight || b.at - a.at);
  const started = new Set([...h.watched, ...h.progress].map((x) => x.id));
  const saved = new Map<string, { type: Kind; at: number }>();
  for (const l of h.library) {
    const type = kindOf(l.type);
    if (type && !started.has(l.id) && !by.has(l.id)) saved.set(l.id, { type, at: Math.max(l.at, saved.get(l.id)?.at ?? 0) });
  }
  // Weighted sample without replacement (Efraimidis-Spirakis): key = u^(1/w), highest keys win.
  const rand = prng(fnv1a(`library:${salt}`));
  const sample = [...saved]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([id, l]) => ({ id, ...l, key: rand() ** (1 / 0.5 ** (Math.max(0, now - l.at) / 86400_000 / LIBRARY_HALF_LIFE_DAYS)) }))
    .sort((a, b) => b.key - a.key);
  return (['movie', 'series'] as const).flatMap((t) => [
    ...seeds.filter((s) => s.type === t).slice(0, perType),
    ...sample.filter((l) => l.type === t).slice(0, LIBRARY_SEEDS_PER_TYPE)
      .map((l): Seed => ({ id: l.id, type: t, weight: LIBRARY_WEIGHT, at: l.at, from: 'library' })),
  ]);
}

/** Seeds that may give a "Because you watched" row: the most weighted watched titles. */
export const BECAUSE_POOL = 10;
/** "Because you watched" rows per type (row 1, 2, 3…). */
export const BECAUSE_ROWS = 5;

/** The watched seeds of the day for the "Because you watched" rows, in row order (a different draw for each salt). */
export function becauseSeeds(seeds: Seed[], type: Kind, salt: string): Seed[] {
  const pool = seeds.filter((s) => s.type === type && s.from === 'watched').slice(0, BECAUSE_POOL);
  const rand = prng(fnv1a(`because:${type}:${salt}`));
  return pool.map((s) => ({ s, key: rand() ** (1 / s.weight) })).sort((a, b) => b.key - a.key).slice(0, BECAUSE_ROWS).map((x) => x.s);
}

/** A TMDB list result (recommendations, similar). */
export interface TmdbHit { id: number; vote_count?: number; vote_average?: number; release_date?: string; first_air_date?: string; adult?: boolean; genre_ids?: number[]; original_language?: string }

export interface SeedLists {
  tmdb: number;
  weight: number;
  recommendations: TmdbHit[];
  similar: TmdbHit[];
  /** The seed's genres and votes (from its TMDB details, when read). */
  genres?: number[];
  votes?: number;
}

export interface Pick { tmdb: number; score: number; /** The seed that contributed most. */ because: number }

/** Very well-known titles weigh less (the viewer has likely heard of them already), and so do little-known ones. */
export function fameFactor(votes = 0): number {
  const obscure = votes < 100 ? 0.7 : votes < 300 ? 0.85 : 1;
  return obscure / (1 + Math.max(0, Math.log10(votes + 1) - 3.5) * 0.6);
}

/** Old titles and poorly rated ones weigh less (TMDB's recommendations for little-known films are noisy). */
export function qualityFactor(h: TmdbHit, today: string): number {
  const years = Number(today.slice(0, 4)) - Number((h.release_date || h.first_air_date || today).slice(0, 4));
  const age = years > 30 ? 0.5 : years > 15 ? 0.7 : 1;
  const rating = h.vote_average == null ? 1 : h.vote_average < 5.5 ? 0.5 : h.vote_average < 6.5 ? 0.8 : 1;
  return age * rating;
}

/**
 * How far a seed's recommendations can be trusted: TMDB's lists for little-known titles (a few hundred votes or
 * less) are close to random, e.g. cheap TV films of the same season.
 */
export function seedReliability(votes?: number): number {
  return votes == null ? 1 : Math.min(1, Math.max(0.3, Math.log10(votes + 1) / 3));
}

/** Share of the seeds' weight per genre: what the viewer watches most. */
export function genreProfile(lists: SeedLists[]): Map<number, number> {
  const out = new Map<number, number>();
  let total = 0;
  for (const l of lists) {
    if (!l.genres?.length) continue;
    total += l.weight;
    for (const g of l.genres) out.set(g, (out.get(g) ?? 0) + l.weight);
  }
  for (const [g, w] of out) out.set(g, w / total);
  return out;
}

/** Titles in genres the viewer rarely watches weigh less (×0.6 with none in common, up to ×1.4). */
export function genreFactor(h: TmdbHit, profile: Map<number, number>): number {
  if (!profile.size || !h.genre_ids?.length) return 1;
  const shares = h.genre_ids.map((g) => profile.get(g) ?? 0).sort((a, b) => b - a).slice(0, 2);
  return 0.6 + 0.8 * (shares.reduce((a, b) => a + b, 0) / shares.length);
}

/**
 * Candidates scored by the seeds that suggest them (earlier positions count more; TMDB's "similar" titles, matched
 * on genres and keywords, are much noisier than its recommendations: only for seeds with few of those; little-known
 seeds count less; genres the viewer watches count more, from `profile`, by default the seeds' own), minus the
 * excluded ones (watched, saved, the seeds), unreleased and obscure titles. The order is then spread out: each
 * further title suggested mainly by the same seed weighs a bit less, so one series does not fill the row.
 */
export function scoreCandidates(lists: SeedLists[], exclude: Set<number>, today: string, max = 100, profile = genreProfile(lists)): Pick[] {
  const acc = new Map<number, { score: number; top: number; because: number }>();
  const add = (seed: SeedLists, hits: TmdbHit[], weight: number) => {
    hits.forEach((h, rank) => {
      // Anime have rows of their own (as in search): never suggested here.
      if (exclude.has(h.id) || h.adult || (h.vote_count ?? 0) < MIN_VOTES || isAnime(h)) return;
      const date = h.release_date || h.first_air_date;
      if (!date || date > today) return;
      const part = seed.weight * seedReliability(seed.votes) * weight * (1 - rank / 40) * fameFactor(h.vote_count)
        * qualityFactor(h, today) * genreFactor(h, profile);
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
