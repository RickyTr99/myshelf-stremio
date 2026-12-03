// "For you" rows: titles picked from a Nuvio profile's watch history (src/foryou/score.ts), one set per viewer.
// Never computed while a client waits: a request reads the last result and, if it is missing or old, queues a
// refresh; viewers whose apps asked for rows lately are refreshed every REFRESH_HOURS in the background.
import { cacheGet, cacheSet } from '../cache.ts';
import { findTmdbId } from '../enrich.ts';
import { log } from '../log.ts';
import { NuvioError, nuvioAccounts, nuvioHistory, type WatchHistory } from '../nuvio.ts';
import { tmdbGet, tmdbType } from '../sources/tmdb.ts';
import type { Kind, Ref } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { isoDate } from '../util/dates.ts';
import { pickSeeds, scoreCandidates, type Pick, type SeedLists, type TmdbHit } from './score.ts';
import { activeViewers, getViewer, listViewers } from './viewers.ts';

export const REFRESH_HOURS = 6;
/** History titles mapped to TMDB to leave them out (the most recent ones; older ones rarely come up again). */
const EXCLUDE_MAX = 400;
/** A result stays usable this long without a refresh (the viewer stopped using the app, or Nuvio is down). */
const KEEP_DAYS = 14;
/** After a failed refresh, wait this long before trying the same viewer again. */
const RETRY_MS = 30 * 60_000;

export interface ForYou {
  at: number;
  movie: Pick[];
  series: Pick[];
  /** History size and seeds used, for the Status page. */
  watched: number;
  seeds: number;
}

const resultKey = (viewer: string) => `fy:${viewer}`;

export function forYouResult(viewer: string): ForYou | undefined {
  return cacheGet<ForYou>(resultKey(viewer))?.value;
}

const failed = new Map<string, { at: number; error: string }>();

/** Last refresh error of a viewer (in memory), e.g. its Nuvio session expired. */
export const forYouError = (viewer: string) => failed.get(viewer);

/** References for a viewer's "For you" row (empty until the first refresh is done). */
export function forYouRefs(viewer: string, type: Kind): Ref[] {
  const r = forYouResult(viewer);
  if (!r || Date.now() - r.at > REFRESH_HOURS * 3600_000) queueRefresh(viewer);
  return (r?.[type] ?? []).map((p) => ({ type, tmdb: p.tmdb }));
}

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

const hits = (type: Kind, tmdb: number, list: 'recommendations' | 'similar') =>
  tmdbGet<{ results?: TmdbHit[] }>(`/${tmdbType(type)}/${tmdb}/${list}`, {}, 7 * 86400)
    .then((r) => r.results ?? [])
    .catch((e) => {
      log.warn(`for you: TMDB ${list} of ${type} ${tmdb} failed`, e);
      return [] as TmdbHit[];
    });

/** Compute a viewer's picks from its history (exported for tests). */
export async function computeForYou(h: WatchHistory, now = Date.now()): Promise<ForYou> {
  const seeds = pickSeeds(h, now);
  const exclude = await excluded(h);
  const today = isoDate(new Date(now));
  const out: ForYou = { at: now, movie: [], series: [], watched: h.watched.length, seeds: seeds.length };
  for (const type of ['movie', 'series'] as const) {
    const mine = seeds.filter((s) => s.type === type);
    const lists = (await mapLimit(mine, 4, async (s): Promise<SeedLists | undefined> => {
      const tmdb = await toTmdb(s.id, type);
      if (!tmdb) return undefined;
      exclude[type].add(tmdb);
      const recommendations = await hits(type, tmdb, 'recommendations');
      // Similar titles only stand in for missing recommendations (see scoreCandidates).
      const similar = recommendations.length < 10 ? await hits(type, tmdb, 'similar') : [];
      return { tmdb, weight: s.weight, recommendations, similar };
    })).filter((x): x is SeedLists => !!x);
    out[type] = scoreCandidates(lists, exclude[type], today);
  }
  return out;
}

export async function refreshForYou(viewerId: string): Promise<ForYou | undefined> {
  const v = getViewer(viewerId);
  if (!v) return undefined;
  const acc = nuvioAccounts().find((a) => a.id === v.account);
  if (!acc || acc.expired) {
    failed.set(viewerId, { at: Date.now(), error: 'auth' });
    return undefined;
  }
  try {
    const started = Date.now();
    const r = await computeForYou(await nuvioHistory(v.account, v.profile));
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
    if (!r || now - r.at > REFRESH_HOURS * 3600_000) {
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

/** Viewer for editor previews: the one that asked last among those with picks. */
export function previewViewer(): string | undefined {
  const all = listViewers().filter((v) => forYouResult(v.id));
  return all.sort((a, b) => (b.seenAt ?? 0) - (a.seenAt ?? 0))[0]?.id;
}
