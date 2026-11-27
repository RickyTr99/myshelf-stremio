// Runtime configuration, read once from the environment.
import path from 'node:path';

function num(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

/**
 * Which peers may set X-Forwarded-For/-Proto/-Host (Fastify's trustProxy): "true", "false", a hop count, or a list of
 * addresses, CIDR ranges and the names loopback, linklocal, uniquelocal. Default: private networks only, where a
 * reverse proxy usually sits; a client from the internet then cannot pick its own address.
 */
function trustProxy(v = process.env.TRUST_PROXY?.trim()): boolean | string | ((addr: string, hop: number) => boolean) {
  if (!v) return 'loopback,linklocal,uniquelocal';
  if (/^(true|yes|on)$/i.test(v)) return true;
  if (/^(false|no|off|0)$/i.test(v)) return false;
  if (/^\d+$/.test(v)) {
    const hops = Number(v);
    return (_addr, hop) => hop < hops;
  }
  return v;
}

export const config = {
  port: num('PORT', 7000),
  /** Not HOST: some shells export HOST with the machine name. */
  host: process.env.LISTEN_HOST || '0.0.0.0',
  trustProxy: trustProxy(),
  /** Public URL of this server, used only to print install links. */
  baseUrl: (process.env.BASE_URL || '').replace(/\/+$/, ''),
  dataDir: path.resolve(process.env.DATA_DIR || 'data'),
  /** TMDB v4 read access token (preferred) or v3 API key. */
  tmdbToken: process.env.TMDB_TOKEN || '',
  tmdbApiKey: process.env.TMDB_API_KEY || '',
  traktClientId: process.env.TRAKT_CLIENT_ID || '',
  mdblistApiKey: process.env.MDBLIST_API_KEY || '',
  tvdbApiKey: process.env.TVDB_API_KEY || '',
  /** Items per catalog page returned to the client. */
  pageSize: num('PAGE_SIZE', 50),
  /** Seconds a catalog response stays fresh. */
  catalogTtl: num('CATALOG_TTL', 3 * 3600),
  /** Keep home rows warm in the background (WARMUP=0 turns it off, e.g. on a standby copy). */
  warmup: !['0', 'false', 'no', 'off'].includes((process.env.WARMUP || '').toLowerCase()),
  /** Upper bound of the cache in the database, in MB: past it the least recently refreshed entries go. */
  cacheMaxMb: num('CACHE_MAX_MB', 1024),
  logLevel: process.env.LOG_LEVEL || 'info',
};
