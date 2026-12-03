// Row actions shared by the editor API and MCP.
import { forceRefresh } from '../cache.ts';
import { getCatalog, isPersonal } from '../addon/catalog.ts';
import { previewViewer, refreshForYou } from '../foryou/index.ts';
import { catalogKey } from '../profile/resolve.ts';
import { loadProfile } from '../profile/store.ts';
import { catalogFailure, catalogLastGood } from '../status.ts';
import { ActionError, notFound } from './errors.ts';
import { PREVIEW_MAX } from './preview.ts';
import { requireProfile } from './profiles.ts';

/**
 * Rebuild a row now, asking its sources again (posters and titles already known stay cached). "For you" rows: the
 * Nuvio profile `viewer` (default: the editor's preview one) gets new picks, other titles than before.
 */
export async function refreshRow(slug: string, type: string, id: string, viewer?: string) {
  const sp = requireProfile(slug);
  const lp = loadProfile(sp.token)!;
  const c = lp.byKey.get(catalogKey(type, id));
  if (!c) throw notFound();
  const who = isPersonal(lp, c) ? previewViewer(viewer) : undefined;
  if (who && !(await refreshForYou(who, true))) throw new ActionError('unavailable', 'nuvio');
  const metas = await forceRefresh((k) => /^(cat|http|src):/.test(k), () => getCatalog(lp, type, id, {}, who));
  return {
    lastGood: catalogLastGood(sp.slug, type, id) ?? null,
    failure: catalogFailure(sp.slug, type, id) ?? null,
    metas: (metas ?? []).slice(0, PREVIEW_MAX),
  };
}
