// Anime with a new episode in the last N days: AniList airing schedule, IDs mapped with ARM (arm.haglund.dev).
import { cached } from '../cache.ts';
import { fetchJson } from '../http.ts';
import type { Ref } from '../types.ts';

const QUERY = `query ($from: Int, $to: Int, $page: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $from, airingAt_lesser: $to, sort: TIME_DESC) {
      media { id isAdult format popularity }
    }
  }
}`;

interface Schedule { media: { id: number; isAdult: boolean; format: string; popularity: number } | null }
interface AniPage { data: { Page: { pageInfo: { hasNextPage: boolean }; airingSchedules: Schedule[] } } }
interface ArmIds { anilist?: number; imdb?: string | null; themoviedb?: number | null }

const FORMATS = new Set(['TV', 'TV_SHORT', 'ONA']);

async function airingMedia(days: number): Promise<number[]> {
  const to = Math.floor(Date.now() / 1000);
  const from = to - days * 86400;
  const pop = new Map<number, number>();
  for (let page = 1; page <= 10; page++) {
    const res = await fetchJson<AniPage>('https://graphql.anilist.co', {
      method: 'POST',
      body: { query: QUERY, variables: { from, to, page } },
      label: 'AniList',
    });
    for (const s of res.data.Page.airingSchedules) {
      const m = s.media;
      if (m && !m.isAdult && FORMATS.has(m.format)) pop.set(m.id, m.popularity);
    }
    if (!res.data.Page.pageInfo.hasNextPage) break;
  }
  return [...pop.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

async function mapIds(anilistIds: number[]): Promise<Map<number, ArmIds>> {
  const out = new Map<number, ArmIds>();
  for (let i = 0; i < anilistIds.length; i += 100) {
    const chunk = anilistIds.slice(i, i + 100);
    const res = await fetchJson<Array<ArmIds | null>>('https://arm.haglund.dev/api/v2/ids', {
      method: 'POST',
      body: chunk.map((anilist) => ({ anilist })),
      label: 'ARM',
    });
    res.forEach((r, j) => r && out.set(chunk[j], r));
  }
  return out;
}

export function listAnimeAiring(days = 7): Promise<Ref[]> {
  return cached<Ref[]>(`src:anime_airing:${days}`, { ttl: 3 * 3600, reject: (v) => v.length === 0 }, async () => {
    const ids = await airingMedia(days);
    const map = await mapIds(ids);
    const refs: Ref[] = [];
    for (const id of ids) {
      const m = map.get(id);
      if (m && (m.imdb || m.themoviedb)) refs.push({ type: 'series', imdb: m.imdb ?? undefined, tmdb: m.themoviedb ?? undefined });
    }
    return refs;
  });
}
