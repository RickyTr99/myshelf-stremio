// Catalogs of another Stremio addon: the manifest URL and a catalog ID, read like a Stremio client does.
// Only titles with an IMDb (tt…) or TMDB (tmdb:…) ID are kept; enrichment is ours, as for every source.
import { fetchJsonCached } from '../http.ts';
import type { Kind, Ref } from '../types.ts';

interface AddonMeta { id?: string; type?: string }
interface CatalogPage { metas?: AddonMeta[] }
interface Manifest { name?: string; catalogs?: { id: string; type: string; name?: string; extra?: { name: string; isRequired?: boolean }[] }[] }

const TTL = 3 * 3600;
/** Pages read at most (Stremio pages are usually 20-100 titles). */
const MAX_PAGES = 5;

/** "https://host/x/manifest.json" → "https://host/x". */
export function addonBase(url: string): string {
  return url.trim().replace(/\/manifest\.json$/i, '').replace(/\/+$/, '');
}

export function addonRef(id: string | undefined, type: Kind): Ref | undefined {
  if (!id) return undefined;
  if (/^tt\d+$/.test(id)) return { type, imdb: id };
  const m = /^tmdb:(\d+)$/.exec(id);
  return m ? { type, tmdb: Number(m[1]) } : undefined;
}

const label = (url: string) => `addon ${new URL(addonBase(url)).host}`;

export async function listAddon(def: { url: string; catalog: string; maxItems?: number }, type: Kind): Promise<Ref[]> {
  const base = addonBase(def.url);
  const max = def.maxItems ?? 100;
  const refs: Ref[] = [];
  const seen = new Set<string>();
  for (let page = 0, skip = 0; page < MAX_PAGES && refs.length < max; page++) {
    const path = `/catalog/${type}/${encodeURIComponent(def.catalog)}${skip ? `/skip=${skip}` : ''}.json`;
    const res = await fetchJsonCached<CatalogPage>(`addon:${base}${path}`, TTL, base + path, { label: label(def.url) });
    const metas = res.metas ?? [];
    for (const m of metas) {
      const r = addonRef(m.id, type);
      if (r && !seen.has(m.id!)) { seen.add(m.id!); refs.push(r); }
    }
    if (metas.length === 0 || metas.length < 20) break;
    skip += metas.length;
  }
  return refs.slice(0, max);
}

/** Catalogs an addon offers that need no extra (those can be read as a row), for the editor. */
export async function addonCatalogs(url: string): Promise<{ name: string; catalogs: { id: string; type: string; name: string }[] }> {
  const base = addonBase(url);
  const m = await fetchJsonCached<Manifest>(`addon:${base}/manifest.json`, TTL, `${base}/manifest.json`, { label: label(url) });
  const catalogs = (m.catalogs ?? [])
    .filter((c) => (c.type === 'movie' || c.type === 'series') && !(c.extra ?? []).some((e) => e.isRequired))
    .map((c) => ({ id: c.id, type: c.type, name: c.name ?? c.id }));
  return { name: m.name ?? base, catalogs };
}
