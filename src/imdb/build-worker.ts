// Worker thread that streams IMDb's title.episode.tsv.gz into a new SQLite file (see episodes.ts). It runs apart
// with a small heap so that parsing ~10 million lines does not grow the server's memory (standby copies run in 256 MB).
import readline from 'node:readline';
import { Readable } from 'node:stream';
import type { ReadableStream } from 'node:stream/web';
import { parentPort, workerData } from 'node:worker_threads';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';

const { url, file, userAgent, schema } = workerData as { url: string; file: string; userAgent: string; schema: string };

async function run(): Promise<{ status: number; count: number }> {
  const res = await fetch(url, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(10 * 60_000) });
  if (!res.ok || !res.body) return { status: res.status, count: 0 };
  const out = new Database(file);
  try {
    out.pragma('journal_mode = OFF');
    out.pragma('synchronous = OFF');
    out.pragma('cache_size = -4000');
    out.exec(schema);
    const ins = out.prepare('INSERT OR IGNORE INTO ep VALUES (?, ?, ?, ?)');
    const flush = out.transaction((rows: number[][]) => { for (const r of rows) ins.run(r[0], r[1], r[2], r[3]); });
    const lines = readline.createInterface({ input: Readable.fromWeb(res.body as ReadableStream).pipe(zlib.createGunzip()), crlfDelay: Infinity });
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
      if (batch.length >= 5000) {
        flush(batch);
        count += batch.length;
        batch = [];
      }
    }
    flush(batch);
    return { status: res.status, count: count + batch.length };
  } finally {
    out.close();
  }
}

run().then((r) => parentPort!.postMessage(r), (e: unknown) => parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) }));
