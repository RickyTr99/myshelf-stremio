// MDBList lists by numeric ID. Needs the user's own MDBLIST_API_KEY.
import { getKey } from '../secrets.ts';
import { fetchJsonCached } from '../http.ts';
import type { Kind, Ref } from '../types.ts';

interface MdbItem { id?: number; tmdb_id?: number; imdb_id?: string; mediatype?: string }
type MdbResponse = MdbItem[] | { movies?: MdbItem[]; shows?: MdbItem[] };

export async function listMdblist(listId: number, type: Kind): Promise<Ref[]> {
  const apiKey = getKey('mdblist');
  if (!apiKey) throw new Error('MDBList: MDBLIST_API_KEY missing');
  const url = `https://api.mdblist.com/lists/${listId}/items?limit=1000&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetchJsonCached<MdbResponse>(`mdblist:${listId}`, 12 * 3600, url, { label: `MDBList ${listId}` });
  const all = Array.isArray(res) ? res : [...(res.movies ?? []), ...(res.shows ?? [])];
  const want = type === 'movie' ? 'movie' : 'show';
  return all
    .filter((i) => !i.mediatype || i.mediatype === want)
    .map((i) => ({ type, tmdb: i.tmdb_id ?? i.id, imdb: i.imdb_id || undefined }))
    .filter((r) => r.tmdb || r.imdb);
}
