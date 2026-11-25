// API keys of the user's own accounts. Set from the editor (stored in the settings table) or in .env; the editor's
// value wins, clearing it falls back to .env. Keys never leave the server whole: the editor sees the last digits.
import { config } from './config.ts';
import { getDb } from './db.ts';
import { USER_AGENT } from './http.ts';

export const KEY_NAMES = ['tmdb', 'trakt', 'mdblist'] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const ENV: Record<KeyName, () => string> = {
  tmdb: () => config.tmdbToken || config.tmdbApiKey,
  trakt: () => config.traktClientId,
  mdblist: () => config.mdblistApiKey,
};

const settingKey = (name: KeyName) => `key.${name}`;

function stored(name: KeyName): string {
  const r = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(settingKey(name)) as { value: string } | undefined;
  return r?.value ?? '';
}

export function getKey(name: KeyName): string {
  return stored(name) || ENV[name]();
}

export function keySource(name: KeyName): 'editor' | 'env' | null {
  if (stored(name)) return 'editor';
  return ENV[name]() ? 'env' : null;
}

/** Save a key set from the editor; empty removes it (the .env value, if any, applies again). */
export function setKey(name: KeyName, value: string): void {
  const db = getDb();
  if (value) db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(settingKey(name), value);
  else db.prepare('DELETE FROM settings WHERE key = ?').run(settingKey(name));
}

/** Which keys are present (the sources that need a missing key are off). */
export const keys = {
  tmdb: () => Boolean(getKey('tmdb')),
  trakt: () => Boolean(getKey('trakt')),
  mdblist: () => Boolean(getKey('mdblist')),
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
  } else {
    url = `https://api.mdblist.com/user?apikey=${encodeURIComponent(value)}`;
  }
  try {
    const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, ...headers }, signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    if (res.ok) return 'ok';
    return res.status === 401 || res.status === 403 ? 'invalid' : 'unreachable';
  } catch {
    return 'unreachable';
  }
}
