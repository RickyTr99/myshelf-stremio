// API keys of the user's own accounts, stored in the settings table and managed from the editor. A key in .env is
// only a seed: copied once (and again if the .env value changes), after which the editor can replace or delete it.
// Keys never leave the server whole: the editor sees the last digits.
import { config } from './config.ts';
import { getDb, getSetting, setSetting } from './db.ts';
import { USER_AGENT } from './http.ts';

export const KEY_NAMES = ['tmdb', 'trakt', 'mdblist', 'tvdb'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const ENV: Record<KeyName, () => string> = {
  tmdb: () => config.tmdbToken || config.tmdbApiKey,
  trakt: () => config.traktClientId,
  mdblist: () => config.mdblistApiKey,
  tvdb: () => config.tvdbApiKey,
};

const settingKey = (name: KeyName) => `key.${name}`;
/** The .env value last copied, so an unchanged .env doesn't bring back a key deleted in the editor. */
const seedKey = (name: KeyName) => `key.${name}.env`;

const seeded = new WeakSet<object>();

/** Copy the .env keys that are new or changed since the last copy (done once per database, on first use). */
export function seedKeysFromEnv(): void {
  for (const name of KEY_NAMES) {
    const env = ENV[name]();
    if (env && env !== getSetting(seedKey(name))) {
      setSetting(settingKey(name), env);
      setSetting(seedKey(name), env);
    }
  }
}

function db() {
  const d = getDb();
  if (!seeded.has(d)) {
    seeded.add(d);
    seedKeysFromEnv();
  }
  return d;
}

export function getKey(name: KeyName): string {
  const r = db().prepare('SELECT value FROM settings WHERE key = ?').get(settingKey(name)) as { value: string } | undefined;
  return r?.value ?? '';
}

/** Save a key; empty deletes it. */
export function setKey(name: KeyName, value: string): void {
  if (value) db().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(settingKey(name), value);
  else db().prepare('DELETE FROM settings WHERE key = ?').run(settingKey(name));
}

/** Which keys are present (the sources that need a missing key are off). */
export const keys = {
  tmdb: () => Boolean(getKey('tmdb')),
  trakt: () => Boolean(getKey('trakt')),
  mdblist: () => Boolean(getKey('mdblist')),
  tvdb: () => Boolean(getKey('tvdb')),
};

/** TMDB accepts a v4 read access token (a JWT, sent as Bearer) or a v3 API key (a query parameter). */
export function tmdbAuth(value = getKey('tmdb')): { bearer?: string; apiKey?: string } {
  if (!value) return {};
  return value.includes('.') ? { bearer: value } : { apiKey: value };
}

/** Last characters of a key, enough to recognize it. */
export const keyHint = (value: string) => (value ? `…${value.slice(-4)}` : '');

export type KeyCheck = 'ok' | 'invalid' | 'unreachable';

/** Ask the service whether the key works: 401/403 means it doesn't, other failures say nothing about it. */
export async function checkKey(name: KeyName, value: string): Promise<KeyCheck> {
  let url: string;
  let headers: Record<string, string> = {};
  if (name === 'tmdb') {
    const auth = tmdbAuth(value);
    url = `https://api.themoviedb.org/3/configuration${auth.apiKey ? `?api_key=${encodeURIComponent(auth.apiKey)}` : ''}`;
    if (auth.bearer) headers = { Authorization: `Bearer ${auth.bearer}` };
  } else if (name === 'trakt') {
    url = 'https://api.trakt.tv/movies/trending?limit=1';
    headers = { 'Content-Type': 'application/json', 'trakt-api-version': '2', 'trakt-api-key': value };
  } else if (name === 'tvdb') {
    url = 'https://api4.thetvdb.com/v4/login';
  } else {
    url = `https://api.mdblist.com/user?apikey=${encodeURIComponent(value)}`;
  }
  try {
    const res = name === 'tvdb'
      ? await fetch(url, {
          method: 'POST',
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json' },
          body: JSON.stringify({ apikey: value }),
          signal: AbortSignal.timeout(10_000),
        })
      : await fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    if (res.ok) return 'ok';
    return res.status === 401 || res.status === 403 ? 'invalid' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}
