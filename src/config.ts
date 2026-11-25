// Runtime configuration, read once from the environment.
import path from 'node:path';

function num(name: string, fallback: number): number {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  port: num('PORT', 7000),
  /** Not HOST: some shells export HOST with the machine name. */
  host: process.env.LISTEN_HOST || '0.0.0.0',
  /** Public URL of this server, used only to print install links. */
  baseUrl: (process.env.BASE_URL || '').replace(/\/+$/, ''),
  dataDir: path.resolve(process.env.DATA_DIR || 'data'),
  /** TMDB v4 read access token (preferred) or v3 API key. */
  tmdbToken: process.env.TMDB_TOKEN || '',
  tmdbApiKey: process.env.TMDB_API_KEY || '',
  traktClientId: process.env.TRAKT_CLIENT_ID || '',
  mdblistApiKey: process.env.MDBLIST_API_KEY || '',
  /** Items per catalog page returned to the client. */
  pageSize: num('PAGE_SIZE', 50),
  /** Seconds a catalog response stays fresh. */
  catalogTtl: num('CATALOG_TTL', 3 * 3600),
  logLevel: process.env.LOG_LEVEL || 'info',
  /** Password of the web editor (/ui). Empty: the editor is disabled. */
  uiPassword: process.env.UI_PASSWORD || '',
};

export const keys = {
  tmdb: () => Boolean(config.tmdbToken || config.tmdbApiKey),
  trakt: () => Boolean(config.traktClientId),
  mdblist: () => Boolean(config.mdblistApiKey),
};
