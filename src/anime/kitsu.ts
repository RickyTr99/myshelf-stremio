// Episode counts of Kitsu entries (public API, no key): an episode number past the end of an entry means the mapping
// is incomplete, and the episode keeps its ordinary ID.
import { cached } from '../cache.ts';
import { fetchJson } from '../http.ts';
import { log } from '../log.ts';

interface KitsuPage { data: Array<{ id: string; attributes: { episodeCount: number | null; status?: string } }> }

/** Episode count of each entry; missing when unknown (airing, or Kitsu unreachable). */
export async function kitsuEpisodeCounts(ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const unique = [...new Set(ids)].sort((a, b) => a - b);
  for (let i = 0; i < unique.length; i += 20) {
    const chunk = unique.slice(i, i + 20);
    try {
      const counts = await cached<Record<string, number | null>>(`kitsu:count:${chunk.join(',')}`, { ttl: 3 * 86400 }, async () => {
        const res = await fetchJson<KitsuPage>(
          `https://kitsu.io/api/edge/anime?filter[id]=${chunk.join(',')}&fields[anime]=episodeCount,status&page[limit]=20`,
          { label: 'Kitsu', headers: { Accept: 'application/vnd.api+json' } },
        );
        const map: Record<string, number | null> = {};
        // A finished entry's count is final; an airing one may be a placeholder.
        for (const d of res.data) map[d.id] = d.attributes.status === 'finished' ? d.attributes.episodeCount : null;
        return map;
      });
      for (const [id, n] of Object.entries(counts)) if (n) out.set(Number(id), n);
    } catch (e) {
      log.warn('Kitsu episode counts unavailable', e);
    }
  }
  return out;
}
