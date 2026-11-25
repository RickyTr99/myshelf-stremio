// Anime ID mapping: which Kitsu entry covers which TMDB season, from Fribb's anime-lists
// (github.com/Fribb/anime-lists, built from Anime-Lists and other public sources). Downloaded once a day into the
// data directory; the last copy is kept, so a failed download changes nothing.
// Stream addons (AIOStreams, Torrentio, the Kitsu addon) look up anime episodes as kitsu:<entry>:<episode>, where
// <episode> counts from 1 inside that Kitsu entry: this module turns a TMDB season/episode into that ID.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { fetchJson } from '../http.ts';
import { log } from '../log.ts';

const URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/refs/heads/master/anime-list-full.json';
const DAY = 86400_000;

/** One Kitsu entry, reduced to what the mapping needs. */
export interface AnimeEntry {
  kitsu: number;
  type: string;
  imdb?: string;
  tmdbTv?: number;
  tmdbMovie?: number;
  tvdb?: number;
  /** TMDB season this entry covers (undefined: unknown, or the whole show). */
  tmdbSeason?: number;
  /** TVDB season (also tells whether a show is split across entries). */
  tvdbSeason?: number;
  /** Episodes of that season before this entry starts, in TMDB's and TVDB's numbering. */
  offset: number;
  tvdbOffset: number;
}

/** Whose season numbering the episodes follow. */
export type Order = 'tmdb' | 'tvdb';
export type AnimeIdKind = 'kitsu' | 'mal' | 'anilist' | 'anidb';

interface RawEntry {
  type?: string;
  kitsu_id?: number | null;
  mal_id?: number | null;
  anilist_id?: number | null;
  anidb_id?: number | null;
  imdb_id?: string[] | string | null;
  themoviedb_id?: { tv?: number; movie?: number } | null;
  tvdb_id?: number | null;
  season?: { tmdb?: number; tvdb?: number } | null;
  episode_offset?: { tmdb?: number; tvdb?: number } | null;
}

let byKitsu = new Map<number, AnimeEntry>();
let byTmdbTv = new Map<number, AnimeEntry[]>();
let byTvdb = new Map<number, AnimeEntry[]>();
let byMal = new Map<number, AnimeEntry>();
let byAnilist = new Map<number, AnimeEntry>();
let byAnidb = new Map<number, AnimeEntry>();
let loadedAt = 0;

const file = () => path.join(config.dataDir, 'anime', 'anime-list-full.json');

export function indexAnimeList(raw: RawEntry[]): void {
  const k = new Map<number, AnimeEntry>();
  const tv = new Map<number, AnimeEntry[]>();
  const tvdb = new Map<number, AnimeEntry[]>();
  const mal = new Map<number, AnimeEntry>();
  const anilist = new Map<number, AnimeEntry>();
  const anidb = new Map<number, AnimeEntry>();
  for (const r of raw) {
    if (!r.kitsu_id) continue;
    const imdb = Array.isArray(r.imdb_id) ? r.imdb_id[0] : r.imdb_id;
    const e: AnimeEntry = {
      kitsu: r.kitsu_id,
      type: r.type ?? '',
      imdb: imdb || undefined,
      tmdbTv: r.themoviedb_id?.tv,
      tmdbMovie: r.themoviedb_id?.movie,
      tvdb: r.tvdb_id ?? undefined,
      tmdbSeason: r.season?.tmdb,
      tvdbSeason: r.season?.tvdb,
      offset: r.episode_offset?.tmdb ?? 0,
      tvdbOffset: r.episode_offset?.tvdb ?? 0,
    };
    k.set(e.kitsu, e);
    if (e.tmdbTv) tv.set(e.tmdbTv, [...(tv.get(e.tmdbTv) ?? []), e]);
    if (e.tvdb) tvdb.set(e.tvdb, [...(tvdb.get(e.tvdb) ?? []), e]);
    if (r.mal_id) mal.set(r.mal_id, e);
    if (r.anilist_id) anilist.set(r.anilist_id, e);
    if (r.anidb_id) anidb.set(r.anidb_id, e);
  }
  byKitsu = k;
  byTmdbTv = tv;
  byTvdb = tvdb;
  byMal = mal;
  byAnilist = anilist;
  byAnidb = anidb;
  loadedAt = Date.now();
}

function loadFile(): boolean {
  try {
    indexAnimeList(JSON.parse(fs.readFileSync(file(), 'utf8')) as RawEntry[]);
    return true;
  } catch {
    return false;
  }
}

/** Download the list if the local copy is missing or older than a day; then (re)load it. */
export async function refreshAnimeList(): Promise<void> {
  const f = file();
  const age = fs.existsSync(f) ? Date.now() - fs.statSync(f).mtimeMs : Infinity;
  if (age > DAY) {
    try {
      const raw = await fetchJson<RawEntry[]>(URL, { label: 'anime-lists', timeoutMs: 60_000 });
      if (!Array.isArray(raw) || raw.length < 1000) throw new Error('unexpected content');
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(`${f}.tmp`, JSON.stringify(raw));
      fs.renameSync(`${f}.tmp`, f);
      indexAnimeList(raw);
      log.info(`anime mapping: ${byKitsu.size} Kitsu entries`);
      return;
    } catch (e) {
      log.warn('anime mapping: download failed, keeping the last copy', e);
    }
  }
  if (!loadedAt || age > DAY) loadFile();
}

/** Load the local copy now (fast) and refresh it daily in background. */
export function startAnimeList(): void {
  loadFile();
  void refreshAnimeList();
  setInterval(() => void refreshAnimeList(), DAY / 4).unref();
}

/** State of the list, for the status page. */
export function animeListStatus(): { entries: number; loadedAt: number; fileAt: number | null } {
  const f = file();
  return { entries: byKitsu.size, loadedAt, fileAt: fs.existsSync(f) ? fs.statSync(f).mtimeMs : null };
}

/** Entry for an anime ID of any supported kind. */
export function animeById(kind: AnimeIdKind, id: number): AnimeEntry | undefined {
  return { kitsu: byKitsu, mal: byMal, anilist: byAnilist, anidb: byAnidb }[kind].get(id);
}

const seasonOf = (e: AnimeEntry, order: Order) => (order === 'tmdb' ? e.tmdbSeason : e.tvdbSeason);
const offsetOf = (e: AnimeEntry, order: Order) => (order === 'tmdb' ? e.offset : e.tvdbOffset);

/** Regular entries (not specials) of a show. */
function seriesEntries(tmdbTv: number | undefined, tvdbId: number | undefined, order: Order): AnimeEntry[] {
  const all = order === 'tvdb' && tvdbId ? byTvdb.get(tvdbId) : tmdbTv ? byTmdbTv.get(tmdbTv) : undefined;
  return (all ?? []).filter((e) => e.tmdbSeason !== 0 && e.tvdbSeason !== 0 && ['TV', 'ONA', 'OVA', 'SPECIAL'].includes(e.type));
}

export const isAnimeShow = (tmdbTv: number) => (byTmdbTv.get(tmdbTv)?.length ?? 0) > 0;

/** How a show maps to Kitsu entries. */
export type ShowMapping =
  | { kind: 'absolute'; entry: AnimeEntry }
  | { kind: 'seasons'; entries: AnimeEntry[]; order: Order }
  | { kind: 'none' };

export function showMapping(tmdbTv: number | undefined, tvdbId?: number, order: Order = 'tmdb'): ShowMapping {
  const entries = seriesEntries(tmdbTv, tvdbId, order);
  if (entries.length === 0) return { kind: 'none' };
  const located = entries.filter((e) => seasonOf(e, order) !== undefined);
  // One entry for the whole show (Dragon Ball Z, One Piece…): episodes are numbered across seasons. Not when other
  // entries of the same TVDB show have their own season (the list knows them only by TVDB): the show is split.
  const one = entries[0];
  if (entries.length === 1 && (seasonOf(one, order) === undefined || seasonOf(one, order) === 1) && !offsetOf(one, order)) {
    const siblings = one.tvdb ? (byTvdb.get(one.tvdb) ?? []).filter((x) => x !== one && (x.tvdbSeason ?? 0) > 0) : [];
    if (siblings.length === 0) return { kind: 'absolute', entry: one };
  }
  return located.length ? { kind: 'seasons', entries: located, order } : { kind: 'none' };
}

/** Kitsu entry and episode number for a season/episode of a show mapped by seasons. */
export function kitsuEpisode(m: { entries: AnimeEntry[]; order: Order }, season: number, episode: number): { kitsu: number; episode: number } | undefined {
  let best: AnimeEntry | undefined;
  for (const e of m.entries) {
    if (seasonOf(e, m.order) !== season || offsetOf(e, m.order) >= episode) continue;
    if (!best || offsetOf(e, m.order) > offsetOf(best, m.order)) best = e;
  }
  return best ? { kitsu: best.kitsu, episode: episode - offsetOf(best, m.order) } : undefined;
}
