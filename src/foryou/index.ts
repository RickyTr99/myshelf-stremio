// "For you" rows: titles picked from a Nuvio profile's watch history (src/foryou/score.ts), one set per viewer.
// Never computed while a client waits: a request reads the last result and, if it is missing or old, queues a
// refresh; viewers whose apps asked for rows lately are refreshed in the background at the shortest period
// their rows ask (a day by default); each row keeps its titles for its own period. The draw (library sample, "Because you watched" seeds) changes with each refresh.
import { isAnimeShow } from '../anime/mapping.ts';
import { cacheGet, cacheSet } from '../cache.ts';
import { findTmdbId } from '../enrich.ts';
import { log } from '../log.ts';
import { NuvioError, nuvioAccounts, nuvioHistory, nuvioProfiles, type WatchHistory } from '../nuvio.ts';
import { isAnime } from '../sources/search.ts';
import { tmdbGet, tmdbType } from '../sources/tmdb.ts';
import type { Kind, Ref } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { isoDate } from '../util/dates.ts';
import { becauseSeeds, genreProfile, pickSeeds, scoreCandidates, type Pick, type SeedLists, type TmdbHit } from './score.ts';
import { activeViewers, getViewer, listViewers } from './viewers.ts';

/** How long a "For you" row keeps the same titles (hours), chosen in each row's editor (`refreshHours`). */
export const REFRESH_CHOICES = [6, 12, 24, 72, 168] as const;
export const DEFAULT_REFRESH = 24;
/** History titles mapped to TMDB to leave them out (the most recent ones; older ones rarely come up again). */
const EXCLUDE_MAX = 400;
/** A result stays usable this long without a refresh (the viewer stopped using the app, or Nuvio is down). */
const KEEP_DAYS = 14;
/** After a failed refresh, wait this long before trying the same viewer again. */
const RETRY_MS = 30 * 60_000;

/** A "Because you watched" row: the seed (TMDB ID) and the titles it suggests. */
export interface Because { seed: number; picks: Pick[] }

export interface ForYou {
  at: number;
  movie: Pick[];
  series: Pick[];
  /** "Because you watched" rows of the day, in order (row 1 = first). */
  because?: Record<Kind, Because[]>;
  /** History size and seeds used (from the library among them), for the Status page. */
  watched: number;
  seeds: number;
  library?: number;
  /** The Nuvio profile's name when last refreshed (Status page, editor previews). */
  name?: string;
  /** Asked from the editor: every row takes the new picks at once, whatever its period. */
  reroll?: boolean;
}

/** Titles in a "Because you watched" row. */
const BECAUSE_MAX = 40;

const resultKey = (viewer: string) => `fy:${viewer}`;

/**
 * Periods asked lately by each viewer's rows (in memory): its picks are recomputed at the shortest one, a day until
 * its apps ask. Entries not asked again for two days are forgotten (a row changed or removed).
 */
const wanted = new Map<string, Map<string, { hours: number; at: number }>>();

function noteWanted(viewer: string, row: string, hours: number, now: number): void {
  let m = wanted.get(viewer);
  if (!m) wanted.set(viewer, (m = new Map()));
  m.set(row, { hours, at: now });
}

export function viewerPeriod(viewer: string, now = Date.now()): number {
  let min = Infinity;
  for (const [row, w] of wanted.get(viewer) ?? []) {
    if (now - w.at > 2 * 86400_000) wanted.get(viewer)!.delete(row);
    else min = Math.min(min, w.hours);
  }
  return Number.isFinite(min) ? min : DEFAULT_REFRESH;
}

/** Missing, older than the viewer's period, or computed before "Because you watched" rows existed. */
const due = (r: ForYou | undefined, viewer: string, now = Date.now()) => !r || !r.because || now - r.at > viewerPeriod(viewer, now) * 3600_000;

export function forYouResult(viewer: string): ForYou | undefined {
  return cacheGet<ForYou>(resultKey(viewer))?.value;
}

const failed = new Map<string, { at: number; error: string }>();

/** Last refresh error of a viewer (in memory), e.g. its Nuvio session expired. */
export const forYouError = (viewer: string) => failed.get(viewer);

/** A row as served: its titles (TMDB IDs) and, for "Because you watched", the seed. */
interface RowSnap { at: number; src: number; seed?: number; picks: number[] }

/** A "For you" row asking for its titles: `key` names it (profile, type, ID), `hours` how long it keeps them. */
export interface RowAsk { key: string; type: Kind; because?: number; hours?: number }

/**
 * A viewer's "For you" row, or its "Because you watched" row `because`: the titles it showed last, kept for the row's
 * period, then the latest picks (empty until the first refresh). The editor's refresh button (a reroll) renews every row.
 */
export function forYouRow(viewer: string, ask: RowAsk, now = Date.now()): { seed?: number; picks: number[] } {
  const hours = ask.hours ?? DEFAULT_REFRESH;
  noteWanted(viewer, ask.key, hours, now);
  const r = forYouResult(viewer);
  if (due(r, viewer, now)) queueRefresh(viewer);
  const key = `fyrow:${viewer}:${ask.key}`;
  const snap = cacheGet<RowSnap>(key)?.value;
  if (!r) return snap ?? { picks: [] };
  const renew = !snap || (r.at > snap.src && (r.reroll || now - snap.at >= hours * 3600_000));
  if (!renew) return snap;
  const b = ask.because ? r.because?.[ask.type][ask.because - 1] : undefined;
  const picks = (ask.because ? b?.picks : r[ask.type]) ?? [];
  const next: RowSnap = { at: now, src: r.at, ...(b ? { seed: b.seed } : {}), picks: picks.map((p) => p.tmdb) };
  cacheSet(key, next, KEEP_DAYS * 86400);
  return next;
}

export const forYouRefs = (viewer: string, ask: RowAsk): Ref[] => forYouRow(viewer, ask).picks.map((tmdb) => ({ type: ask.type, tmdb }));

/** IMDb or TMDB ID as stored by the apps → TMDB ID (other IDs, e.g. kitsu:…, are skipped). */
async function toTmdb(id: string, type: Kind): Promise<number | undefined> {
  const m = /^tmdb:(\d+)/.exec(id);
  if (m) return Number(m[1]);
  const imdb = /^(tt\d+)/.exec(id)?.[1];
  return imdb ? findTmdbId(type, imdb).catch(() => undefined) : undefined;
}

const typeOf = (t: string): Kind | undefined => (t === 'movie' ? 'movie' : t === 'series' || t === 'tv' ? 'series' : undefined);

/** Everything watched, in progress or saved, most recent first, as TMDB IDs per type. */
async function excluded(h: WatchHistory): Promise<Record<Kind, Set<number>>> {
  const latest = new Map<string, { type: Kind; at: number }>();
  for (const x of [...h.watched, ...h.progress, ...h.library]) {
    const type = typeOf(x.type);
    if (!type) continue;
    const k = `${type}:${x.id}`;
    if ((latest.get(k)?.at ?? -1) < x.at) latest.set(k, { type, at: x.at });
  }
  const ids = [...latest].sort((a, b) => b[1].at - a[1].at).slice(0, EXCLUDE_MAX);
  const out: Record<Kind, Set<number>> = { movie: new Set(), series: new Set() };
  await mapLimit(ids, 8, async ([k, v]) => {
    const tmdb = await toTmdb(k.slice(k.indexOf(':') + 1), v.type);
    if (tmdb) out[v.type].add(tmdb);
  });
  return out;
}

/** Films shorter than this are shorts (often played by chance, e.g. an extra after a feature): not seeds. */
const SHORT_MINUTES = 40;

interface SeedInfo { skip: boolean; genres?: number[]; votes?: number }

/**
 * A seed's genres and votes; `skip` for Japanese animation (as search tells anime apart), shows in the anime list
 * and shorts: they say little about the films and series to suggest.
 */
async function seedInfo(type: Kind, tmdb: number): Promise<SeedInfo> {
  type Details = { genres?: Array<{ id: number }>; original_language?: string; vote_count?: number; runtime?: number };
  const d = await tmdbGet<Details>(`/${tmdbType(type)}/${tmdb}`, {}, 30 * 86400).catch(() => undefined);
  const genres = d?.genres?.map((g) => g.id);
  const skip = (type === 'series' && isAnimeShow(tmdb))
    || (!!d && isAnime({ genre_ids: genres, original_language: d.original_language }))
    || (type === 'movie' && !!d?.runtime && d.runtime < SHORT_MINUTES);
  return { skip, ...(genres ? { genres } : {}), ...(d?.vote_count != null ? { votes: d.vote_count } : {}) };
}

const hits = (type: Kind, tmdb: number, list: 'recommendations' | 'similar') =>
  tmdbGet<{ results?: TmdbHit[] }>(`/${tmdbType(type)}/${tmdb}/${list}`, {}, 7 * 86400)
    .then((r) => r.results ?? [])
    .catch((e) => {
      log.warn(`for you: TMDB ${list} of ${type} ${tmdb} failed`, e);
      return [] as TmdbHit[];
    });

/**
 * Compute a viewer's picks from its history (exported for tests). `salt` sets the day's draw: the same salt gives
 * the same library sample and "Because you watched" seeds. `avoid`: titles left out this time (a reroll).
 */
export async function computeForYou(h: WatchHistory, now = Date.now(), salt = '', avoid?: Record<Kind, number[]>): Promise<ForYou> {
  const today = isoDate(new Date(now));
  const seeds = pickSeeds(h, now, `${today}:${salt}`);
  const exclude = await excluded(h);
  for (const type of ['movie', 'series'] as const) for (const id of avoid?.[type] ?? []) exclude[type].add(id);
  const out: ForYou = {
    at: now, movie: [], series: [], because: { movie: [], series: [] },
    watched: h.watched.length, seeds: seeds.length, library: seeds.filter((s) => s.from === 'library').length,
  };
  for (const type of ['movie', 'series'] as const) {
    const mine = seeds.filter((s) => s.type === type);
    const byId = new Map<string, SeedLists>();
    await mapLimit(mine, 4, async (s) => {
      const tmdb = await toTmdb(s.id, type);
      if (!tmdb) return;
      exclude[type].add(tmdb);
      const info = await seedInfo(type, tmdb);
      if (info.skip) return;
      const recommendations = await hits(type, tmdb, 'recommendations');
      // Similar titles only stand in for missing recommendations (see scoreCandidates).
      const similar = recommendations.length < 10 ? await hits(type, tmdb, 'similar') : [];
      byId.set(s.id, { tmdb, weight: s.weight, recommendations, similar, genres: info.genres, votes: info.votes });
    });
    const lists = mine.map((s) => byId.get(s.id)).filter((x): x is SeedLists => !!x);
    const profile = genreProfile(lists);
    out[type] = scoreCandidates(lists, exclude[type], today, 100, profile);
    out.because![type] = becauseSeeds(mine.filter((s) => byId.has(s.id)), type, `${today}:${salt}`)
      .map((s) => byId.get(s.id)!)
      .map((l) => ({ seed: l.tmdb, picks: scoreCandidates([{ ...l, weight: 1 }], exclude[type], today, BECAUSE_MAX, profile) }))
      .filter((b) => b.picks.length > 0);
  }
  return out;
}

/** Titles of the current picks a reroll leaves out (about what the apps show on the first screens). */
const REROLL_AVOID = 20;

/**
 * Recompute a viewer's picks. `reroll` (the editor's refresh button): a new draw (library sample, "Because you
 * watched" seeds) and the first titles shown so far left out, so the rows change.
 */
export async function refreshForYou(viewerId: string, reroll = false): Promise<ForYou | undefined> {
  const v = getViewer(viewerId);
  if (!v) return undefined;
  const acc = nuvioAccounts().find((a) => a.id === v.account);
  if (!acc || acc.expired) {
    failed.set(viewerId, { at: Date.now(), error: 'auth' });
    return undefined;
  }
  try {
    const started = Date.now();
    const prev = reroll ? forYouResult(viewerId) : undefined;
    const avoid = prev && {
      movie: [...prev.movie.slice(0, REROLL_AVOID), ...(prev.because?.movie.flatMap((b) => b.picks.slice(0, REROLL_AVOID / 2)) ?? [])].map((p) => p.tmdb),
      series: [...prev.series.slice(0, REROLL_AVOID), ...(prev.because?.series.flatMap((b) => b.picks.slice(0, REROLL_AVOID / 2)) ?? [])].map((p) => p.tmdb),
    };
    // A new draw each period (the date is part of it too, see computeForYou).
    const period = Math.floor(Date.now() / (viewerPeriod(viewerId) * 3600_000));
    const salt = reroll ? `${viewerId}:${Date.now()}` : `${viewerId}:${period}`;
    const r = await computeForYou(await nuvioHistory(v.account, v.profile), Date.now(), salt, avoid);
    const name = await nuvioProfiles(v.account).then((ps) => ps.find((p) => p.index === v.profile)?.name, () => undefined);
    if (name) r.name = name;
    if (reroll) r.reroll = true;
    cacheSet(resultKey(viewerId), r, KEEP_DAYS * 86400);
    failed.delete(viewerId);
    log.info(`for you: viewer refreshed (${r.watched} watched, ${r.seeds} seeds, ${r.movie.length}+${r.series.length} picks) in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    return r;
  } catch (e) {
    failed.set(viewerId, { at: Date.now(), error: e instanceof NuvioError && e.code === 'auth' ? 'auth' : (e as Error).message });
    log.warn('for you: refresh failed', e);
    return undefined;
  }
}

// One refresh at a time: a household's viewers share most seeds, and Nuvio and TMDB are spared bursts.
const queue = new Set<string>();
let running = false;

export function queueRefresh(viewer: string): void {
  const f = failed.get(viewer);
  if (queue.has(viewer) || (f && Date.now() - f.at < RETRY_MS)) return;
  queue.add(viewer);
  if (!running) void drain();
}

async function drain(): Promise<void> {
  running = true;
  try {
    for (const v of queue) {
      await refreshForYou(v);
      queue.delete(v);
    }
  } finally {
    running = false;
  }
}

/** Queue the viewers that used their rows lately and whose picks are old. */
export function refreshDue(now = Date.now()): number {
  let n = 0;
  for (const v of activeViewers(7, now)) {
    const r = forYouResult(v.id);
    if (due(r, v.id, now)) {
      queueRefresh(v.id);
      n++;
    }
  }
  return n;
}

export function startForYou(): void {
  setTimeout(() => refreshDue(), 90_000).unref();
  setInterval(() => refreshDue(), 30 * 60_000).unref();
}

/** Viewer for editor previews: the one chosen (if it has picks), else the one that asked last among those with picks. */
export function previewViewer(chosen?: string): string | undefined {
  if (chosen && getViewer(chosen) && forYouResult(chosen)) return chosen;
  const all = listViewers().filter((v) => forYouResult(v.id));
  return all.sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0))[0]?.id;
}

export interface ViewerStatus {
  id: string;
  account: string;
  email?: string;
  profile: number;
  name?: string;
  seenAt?: number;
  at?: number;
  watched?: number;
  seeds?: number;
  library?: number;
  picks?: { movie: number; series: number };
  because?: { movie: number; series: number };
  error?: { at: number; error: string };
  queued: boolean;
}

/** Every viewer with its last result and error, for the Status page and the editor's preview picker. */
export function viewersStatus(): ViewerStatus[] {
  const emails = new Map(nuvioAccounts().map((a) => [a.id, a.email]));
  return listViewers().map((v) => {
    const r = forYouResult(v.id);
    const err = failed.get(v.id);
    return {
      id: v.id, account: v.account, profile: v.profile, queued: queue.has(v.id),
      ...(emails.has(v.account) ? { email: emails.get(v.account) } : {}),
      ...(v.seenAt ? { seenAt: v.seenAt } : {}),
      ...(r ? {
        at: r.at, watched: r.watched, seeds: r.seeds, library: r.library ?? 0,
        picks: { movie: r.movie.length, series: r.series.length },
        because: { movie: r.because?.movie.length ?? 0, series: r.because?.series.length ?? 0 },
        ...(r.name ? { name: r.name } : {}),
      } : {}),
      ...(err ? { error: err } : {}),
    };
  });
}
