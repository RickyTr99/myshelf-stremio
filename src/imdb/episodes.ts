// IMDb episode numbering, from IMDb's Non-Commercial Datasets (developer.imdb.com/non-commercial-datasets: personal
// and non-commercial use, local copies allowed). title.episode.tsv.gz gives every episode's show, season and number:
// it is downloaded once a day and indexed into its own SQLite file (<data>/imdb/episodes.db, ~150 MB), kept out of
// the main database. The last copy is kept, so a failed download changes nothing.
// Episodes without a season number (most specials) are not in the index.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';
import { config } from '../config.ts';
import { USER_AGENT } from '../http.ts';
import { log } from '../log.ts';
import { recordRequest } from '../status.ts';

const URL = 'https://datasets.imdbws.com/title.episode.tsv.gz';
const DAY = 86400_000;

export interface ImdbEpisode { season: number; episode: number; tconst: number }

let db: Database.Database | undefined;
let refreshing = false;

const file = () => path.join(config.dataDir, 'imdb', 'episodes.db');
const SCHEMA = 'CREATE TABLE IF NOT EXISTS ep (parent INTEGER, season INTEGER, episode INTEGER, tconst INTEGER, PRIMARY KEY (parent, season, episode)) WITHOUT ROWID';

function open(f: string): Database.Database | undefined {
  try {
    const d = new Database(f, { readonly: true, fileMustExist: true });
    d.prepare('SELECT 1 FROM ep LIMIT 1').get();
    return d;
  } catch {
    return undefined;
  }
}

/** Every numbered episode of a show (tt… ID), in order; empty when unknown or the index is not there yet. */
export function imdbShowEpisodes(showImdb: string): ImdbEpisode[] {
  const m = /^tt(\d+)$/.exec(showImdb);
  if (!m || !db) return [];
  return db.prepare('SELECT season, episode, tconst FROM ep WHERE parent = ? ORDER BY season, episode').all(Number(m[1])) as ImdbEpisode[];
}

/** For tests: an in-memory index with the given rows (show tt number, season, episode, episode tt number). */
export function indexImdbEpisodes(rows: [number, number, number, number][]): void {
  db?.close();
  db = new Database(':memory:');
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT OR IGNORE INTO ep VALUES (?, ?, ?, ?)');
  db.transaction(() => { for (const r of rows) ins.run(...r); })();
}

/** Streams the dataset into a new index file, then swaps it in. */
async function build(f: string): Promise<number> {
  const res = await fetch(URL, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10 * 60_000) });
  recordRequest(URL, res.ok, res.ok ? undefined : `HTTP ${res.status}`);
  if (!res.ok || !res.body) throw new Error(`IMDb datasets: HTTP ${res.status}`);
  const tmp = `${f}.tmp`;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.rmSync(tmp, { force: true });
  const out = new Database(tmp);
  try {
    out.pragma('journal_mode = OFF');
    out.pragma('synchronous = OFF');
    out.exec(SCHEMA);
    const ins = out.prepare('INSERT OR IGNORE INTO ep VALUES (?, ?, ?, ?)');
    const flush = out.transaction((rows: number[][]) => { for (const r of rows) ins.run(r[0], r[1], r[2], r[3]); });
    const lines = readline.createInterface({
      input: Readable.fromWeb(res.body as ReadableStream).pipe(zlib.createGunzip()),
      crlfDelay: Infinity,
    });
    let batch: number[][] = [];
    let count = 0;
    let header = true;
    for await (const line of lines) {
      if (header) { header = false; continue; }
      // tconst, parentTconst, seasonNumber, episodeNumber; \N when missing.
      const [t, p, s, e] = line.split('\t');
      const season = Number(s);
      const episode = Number(e);
      if (!Number.isInteger(season) || !Number.isInteger(episode) || !t?.startsWith('tt') || !p?.startsWith('tt')) continue;
      batch.push([Number(p.slice(2)), season, episode, Number(t.slice(2))]);
      if (batch.length >= 50_000) {
        flush(batch);
        count += batch.length;
        batch = [];
      }
    }
    flush(batch);
    count += batch.length;
    if (count < 100_000) throw new Error(`IMDb datasets: only ${count} episodes`);
    out.close();
    db?.close();
    fs.renameSync(tmp, f);
    db = open(f);
    return count;
  } catch (e) {
    if (out.open) out.close();
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Rebuild the index if missing or older than a day. */
export async function refreshImdbEpisodes(): Promise<void> {
  if (refreshing) return;
  const f = file();
  const age = fs.existsSync(f) ? Date.now() - fs.statSync(f).mtimeMs : Infinity;
  if (age <= DAY) return;
  refreshing = true;
  try {
    const n = await build(f);
    log.info(`IMDb episodes: ${n} indexed`);
  } catch (e) {
    log.warn('IMDb episodes: download failed, keeping the last copy', e);
  } finally {
    refreshing = false;
  }
}

/** Open the local index now and refresh it daily in background. */
export function startImdbEpisodes(): void {
  db = open(file());
  void refreshImdbEpisodes();
  setInterval(() => void refreshImdbEpisodes(), DAY / 4).unref();
}

/** State of the index, for the status page. */
export function imdbEpisodesStatus(): { ready: boolean; fileAt: number | null } {
  const f = file();
  return { ready: !!db, fileAt: fs.existsSync(f) ? fs.statSync(f).mtimeMs : null };
}
