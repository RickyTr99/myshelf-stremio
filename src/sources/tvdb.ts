// TheTVDB v4: episodes of a series in its default order, in a given language. Needs the user's own project API key.
// The login token lasts a month; it is kept in memory and renewed on a 401.
import { cached } from '../cache.ts';
import { HttpError, USER_AGENT } from '../http.ts';
import { recordRequest } from '../status.ts';
import { getKey } from '../secrets.ts';

const BASE = 'https://api4.thetvdb.com/v4';
const ART = 'https://artworks.thetvdb.com';

let token: { key: string; value: string; until: number } | undefined;

async function login(key: string): Promise<string> {
  if (token && token.key === key && token.until > Date.now()) return token.value;
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': USER_AGENT },
    body: JSON.stringify({ apikey: key }),
    signal: AbortSignal.timeout(10_000),
  });
  recordRequest(`${BASE}/login`, res.ok, res.ok ? undefined : `login: HTTP ${res.status}`);
  if (!res.ok) throw new HttpError(res.status, `TVDB login: HTTP ${res.status}`);
  const d = (await res.json()) as { data?: { token?: string } };
  if (!d.data?.token) throw new Error('TVDB login: no token');
  token = { key, value: d.data.token, until: Date.now() + 25 * 86400_000 };
  return token.value;
}

async function get<T>(path: string): Promise<T> {
  const key = getKey('tvdb');
  if (!key) throw new Error('TVDB: no API key');
  for (let attempt = 0; ; attempt++) {
    const t = await login(key);
    const res = await fetch(BASE + path, {
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401 && attempt === 0) {
      token = undefined;
      continue;
    }
    recordRequest(BASE + path, res.ok, res.ok ? undefined : `HTTP ${res.status}`);
    if (!res.ok) throw new HttpError(res.status, `TVDB ${path.split('?')[0]}: HTTP ${res.status}`);
    return (await res.json()) as T;
  }
}

export interface TvdbEpisode {
  seasonNumber: number;
  number: number;
  name?: string | null;
  overview?: string | null;
  aired?: string | null;
  image?: string | null;
  runtime?: number | null;
}

interface Page { data?: { episodes?: TvdbEpisode[] }; links?: { next?: string | null } }

/** TVDB's three-letter code for a TMDB language (it-IT → ita). */
export function tvdbLanguage(language: string): string {
  const map: Record<string, string> = { it: 'ita', en: 'eng', es: 'spa', fr: 'fra', de: 'deu', pt: 'por', nl: 'nld', pl: 'pol', ja: 'jpn', ru: 'rus', sv: 'swe', da: 'dan', fi: 'fin', no: 'nor', tr: 'tur', ko: 'kor', zh: 'zho' };
  return map[language.slice(0, 2)] ?? 'eng';
}

export const tvdbImage = (p?: string | null) => (!p ? undefined : p.startsWith('http') ? p : `${ART}${p.startsWith('/') ? '' : '/'}${p}`);

/** Every episode in the default order, translated where TVDB has it. Cached for 12 hours. */
export function tvdbEpisodes(seriesId: number, lang3: string): Promise<TvdbEpisode[]> {
  return cached<TvdbEpisode[]>(`tvdb:eps:${seriesId}:${lang3}`, { ttl: 12 * 3600 }, async () => {
    const out: TvdbEpisode[] = [];
    for (let page = 0; page < 20; page++) {
      const r = await get<Page>(`/series/${seriesId}/episodes/default/${lang3}?page=${page}`);
      for (const e of r.data?.episodes ?? []) {
        out.push({ seasonNumber: e.seasonNumber, number: e.number, name: e.name, overview: e.overview, aired: e.aired, image: e.image, runtime: e.runtime });
      }
      if (!r.links?.next) break;
    }
    return out;
  });
}
