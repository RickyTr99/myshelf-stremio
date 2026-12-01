// Row actions shared by the editor API and MCP.
import { forceRefresh } from '../cache.ts';
import { getCatalog } from '../addon/catalog.ts';
import { catalogKey } from '../profile/resolve.ts';
import { loadProfile } from '../profile/store.ts';
import { catalogFailure, catalogLastGood } from '../status.ts';
import { notFound } from './errors.ts';
import { PREVIEW_MAX } from './preview.ts';
import { requireProfile } from './profiles.ts';

/** Rebuild a row now, asking its sources again (posters and titles already known stay cached). */
export async function refreshRow(slug: string, type: string, id: string) {
  const sp = requireProfile(slug);
  const lp = loadProfile(sp.token)!;
  if (!lp.byKey.has(catalogKey(type, id))) throw notFound();
  const metas = await forceRefresh((k) => /^(cat|http|src):/.test(k), () => getCatalog(lp, type, id, {}));
  return {
    lastGood: catalogLastGood(sp.slug, type, id) ?? null,
    failure: catalogFailure(sp.slug, type, id) ?? null,
    metas: (metas ?? []).slice(0, PREVIEW_MAX),
  };
}
