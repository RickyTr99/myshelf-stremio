// Entry point: open the database, load profile files, start the server, prune the cache daily.
import { cacheBytes, cachePrune, MAX_KEEP_DAYS } from './cache.ts';
import { pruneTokens } from './mcp/tokens.ts';
import { pruneOldMeta } from './meta/index.ts';
import { pruneCovers } from './addon/billboard.ts';
import { config } from './config.ts';
import { keys } from './secrets.ts';
import { openDb } from './db.ts';
import { startAnimeList } from './anime/mapping.ts';
import { startImdbEpisodes } from './imdb/episodes.ts';
import { startForYou } from './foryou/index.ts';
import { log } from './log.ts';
import { getCatalog } from './addon/catalog.ts';
import { folderCovers } from './addon/covers.ts';
import { installUrl, listProfiles, loadProfile, loadProfilesDir } from './profile/store.ts';
import { buildServer } from './server.ts';
import { announceSetupCode, getAccount } from './ui/auth.ts';

openDb();
loadProfilesDir();
startAnimeList();
startImdbEpisodes();
startForYou();

if (!keys.tmdb()) log.warn('no TMDB key (editor → Settings, or TMDB_TOKEN): catalogs cannot be built');
if (!keys.trakt()) log.info('no Trakt key: Trakt catalogs are disabled');
if (!keys.mdblist()) log.info('no MDBList key: MDBList catalogs are disabled');

if (process.env.UI_PASSWORD) log.warn('UI_PASSWORD is no longer used: the editor account is created on first visit (setup wizard)');
if (!getAccount()) announceSetupCode(`${config.baseUrl || `http://localhost:${config.port}`}/`);

const profiles = listProfiles();
if (profiles.length === 0) log.warn(`no profiles: create one in the editor, put one in ${config.dataDir}/profiles/ or run the "import" command`);
for (const p of profiles) log.info(`profile "${p.slug}": ${installUrl(p.token)}`);

const app = buildServer();
await app.listen({ port: config.port, host: config.host });
log.info(`listening on ${config.host}:${config.port}`);

// Keep the first page of every home row warm, so clients never wait for the sources.
async function warm(): Promise<void> {
  const started = Date.now();
  let n = 0;
  for (const sp of listProfiles()) {
    const p = loadProfile(sp.token);
    // "For you" rows depend on the viewer: refreshed by src/foryou/ for the viewers that use them.
    for (const c of p?.catalogs.filter((c) => c.home && c.source.kind !== 'foryou') ?? []) {
      await getCatalog(p!, c.type, c.id, {}).catch((e) => log.warn(`warm-up ${c.id} failed`, e));
      n++;
    }
    // Collection covers read one page of every catalog in the collections: compute them before anyone asks.
    if (p?.profile.collections?.length) await folderCovers(p).catch((e) => log.warn(`covers for "${p.slug}" failed`, e));
  }
  log.info(`warm-up: ${n} home rows in ${((Date.now() - started) / 1000).toFixed(1)}s`);
}
if (config.warmup) {
  setTimeout(() => void warm(), 2000).unref();
  setInterval(() => void warm(), (config.catalogTtl * 1000) / 2).unref();
} else log.info('warm-up off (WARMUP=0): rows are refreshed only when a client asks');

function prune(): void {
  const n = pruneOldMeta() + cachePrune(config.cacheMaxMb * 1024 * 1024);
  const c = pruneCovers(MAX_KEEP_DAYS);
  if (n || c) log.info(`cache: pruned ${n} entries, ${c} old covers; ${(cacheBytes() / 1048576).toFixed(1)} MB left`);
  pruneTokens();
}
setTimeout(prune, 60_000).unref();
setInterval(prune, 24 * 3600_000).unref();

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    app.close().finally(() => process.exit(0));
  });
}
