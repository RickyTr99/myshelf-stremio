// IMDb episode numbering, from IMDb's Non-Commercial Datasets (developer.imdb.com/non-commercial-datasets: personal
// and non-commercial use, local copies allowed). title.episode.tsv.gz gives every episode's show, season and number:
// it is downloaded once a day and indexed into its own SQLite file (<data>/imdb/episodes.db, ~150 MB), kept out of
// the main database. The last copy is kept, so a failed download changes nothing.
// Episodes without a season number (most specials) are not in the index.
import fs from 'node:fs';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { config } from '../config.ts';
import { USER_AGENT } from '../http.ts';
import { log } from '../log.ts';
import { recordRequest } from '../status.ts';

const DATASET = 'https://datasets.imdbws.com/title.episode.tsv.gz';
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

/** Builds a new index file in a worker thread (bounded memory), then swaps it in. */
async function build(f: string): Promise<number> {
  const tmp = `${f}.tmp`;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.rmSync(tmp, { force: true });
  // Sources run as .ts in development and as .js once built.
  const ext = import.meta.url.endsWith('.ts') ? '.ts' : '.js';
  const r = await new Promise<{ status?: number; count?: number; error?: string }>((resolve, reject) => {
    const w = new Worker(new URL(`./build-worker${ext}`, import.meta.url), {
      workerData: { url: DATASET, file: tmp, userAgent: USER_AGENT, schema: SCHEMA },
      resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 8 },
    });
    w.once('message', resolve);
    w.once('error', reject);
    w.once('exit', (code) => reject(new Error(`IMDb datasets: worker exited (${code})`)));
  });
  try {
    if (r.error) {
      recordRequest(DATASET, false, r.error);
      throw new Error(`IMDb datasets: ${r.error}`);
    }
    recordRequest(DATASET, r.status === 200, r.status === 200 ? undefined : `HTTP ${r.status}`);
    if (r.status !== 200) throw new Error(`IMDb datasets: HTTP ${r.status}`);
    if ((r.count ?? 0) < 100_000) throw new Error(`IMDb datasets: only ${r.count} episodes`);
    db?.close();
    fs.renameSync(tmp, f);
    db = open(f);
    return r.count!;
  } finally {
    fs.rmSync(tmp, { force: true });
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
