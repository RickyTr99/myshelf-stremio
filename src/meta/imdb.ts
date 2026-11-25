// IMDb episode numbering for the video IDs. Stream addons look episodes up as tt…:season:episode in IMDb's numbering,
// which can differ from TMDB's or TVDB's (Lupin: TMDB season 1 holds IMDb seasons 1 and 2; Friends: IMDb splits a
// double episode in season 6). The shown seasons stay ours; only the IDs use IMDb's numbers, read from IMDb's
// datasets (src/imdb/episodes.ts). Specials have no season number there and keep ours.
import { imdbShowEpisodes, type ImdbEpisode } from '../imdb/episodes.ts';
import { log } from '../log.ts';
import { tmdbGet } from '../sources/tmdb.ts';
import { mapLimit } from '../util/async.ts';

export interface Numbered { season: number; episode: number }

/** Most TMDB lookups per show (one per episode, cached a month) for seasons whose numbering differs. */
const MAX_LOOKUPS = 300;
/** Episodes the two totals may differ by and still be the same episodes split differently (one not yet listed…). */
const SAME_TOTAL = 3;

const order = (a: Numbered, b: Numbered) => a.season - b.season || a.episode - b.episode;

function bySeason<T extends Numbered>(list: T[]): Map<number, T[]> {
  const m = new Map<number, T[]>();
  for (const e of list) m.set(e.season, [...(m.get(e.season) ?? []), e]);
  for (const l of m.values()) l.sort(order);
  return m;
}

/**
 * IMDb's season:episode for our regular episodes, only when IMDb splits the same episodes into different seasons
 * (Lupin: 25 episodes in 3 seasons on TMDB, in 4 on IMDb; La casa de papel: 3 and 5). Otherwise our numbers stay:
 * - same seasons: IMDb often differs by a double episode or a special counted as an episode (Doctor Who 7×6,
 *   Seinfeld 3×18), where release names and other addons follow TMDB/TVDB;
 * - totals far apart: IMDb lists seasons not out yet (The Simpsons 39 and 40), not a different split.
 * 1. A season with as many episodes as IMDb's season of the same number: paired in order.
 * 2. Other seasons (TMDB order only): each episode's IMDb ID from TMDB, looked up in IMDb's list.
 * 3. Still unpaired, but the whole show has as many episodes as on IMDb: everything paired in order.
 * Episodes left out keep their own numbers.
 */
export async function imdbNumbering<T extends Numbered>(
  ours: T[], showImdb: string, tmdbTv: number | undefined, imdb: ImdbEpisode[] = imdbShowEpisodes(showImdb),
): Promise<Map<T, Numbered>> {
  const out = new Map<T, Numbered>();
  const regular = ours.filter((e) => e.season > 0).sort(order);
  if (!imdb.length || !regular.length) return out;
  const theirs = bySeason(imdb);
  const mine = bySeason(regular);
  if (mine.size === theirs.size && [...mine.keys()].every((s) => theirs.has(s))) return out;
  if (Math.abs(regular.length - imdb.length) > SAME_TOTAL) return out;
  const pending: T[] = [];
  for (const [s, eps] of mine) {
    const same = theirs.get(s);
    if (same?.length === eps.length) eps.forEach((e, i) => out.set(e, same[i]));
    else pending.push(...eps);
  }
  if (pending.length && tmdbTv !== undefined && pending.length <= MAX_LOOKUPS) {
    const byTconst = new Map(imdb.map((e) => [e.tconst, e]));
    await mapLimit(pending, 6, async (e) => {
      const x = await tmdbGet<{ imdb_id?: string | null }>(`/tv/${tmdbTv}/season/${e.season}/episode/${e.episode}/external_ids`, {}, 30 * 86400)
        .catch(() => undefined);
      const hit = x?.imdb_id?.startsWith('tt') ? byTconst.get(Number(x.imdb_id.slice(2))) : undefined;
      if (hit) out.set(e, hit);
    });
  }
  if (out.size < regular.length && regular.length === imdb.length) {
    if (out.size) log.debug(`IMDb numbering of ${showImdb}: partial match, pairing in order`);
    regular.forEach((e, i) => out.set(e, imdb[i]));
  }
  return out;
}
