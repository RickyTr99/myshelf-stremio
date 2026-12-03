// Row previews shared by the editor API and MCP: the first titles of a saved row, or of a row being edited.
import { getCatalog, previewCatalog } from '../addon/catalog.ts';
import { previewViewer } from '../foryou/index.ts';
import { resolveProfile } from '../profile/resolve.ts';
import { loadProfile } from '../profile/store.ts';
import { ProfileError, validateProfile } from '../profile/validate.ts';
import type { MetaPreview, Profile } from '../types.ts';
import { ActionError, notFound } from './errors.ts';
import { requireProfile } from './profiles.ts';

export const PREVIEW_MAX = 20;

/**
 * First titles of a saved row, as clients get them. "For you" rows: as the Nuvio profile `viewer` sees them (by
 * default the last one that asked).
 */
export async function savedRowPreview(slug: string, type: string, id: string, viewer?: string): Promise<MetaPreview[]> {
  const sp = requireProfile(slug);
  const metas = await getCatalog(loadProfile(sp.token)!, type, id, {}, previewViewer(viewer));
  if (!metas) throw notFound();
  return metas.slice(0, PREVIEW_MAX);
}

/**
 * First titles of a row as edited, before saving: `catalogs` replaces the profile's rows (merged rows may use unsaved
 * rows). A row whose source can't run (missing key) is `unavailable`, with the reason.
 */
export async function previewRow(slug: string, catalogs: unknown, type: string, id: string, limit = PREVIEW_MAX, viewer?: string): Promise<MetaPreview[]> {
  const sp = requireProfile(slug);
  let profile: Profile;
  try {
    profile = validateProfile({ ...sp.profile, catalogs });
  } catch (e) {
    if (e instanceof ProfileError) throw new ActionError('invalid', e.message);
    throw e;
  }
  const resolved = resolveProfile(profile);
  const off = resolved.unavailable.find((u) => u.id === id && u.type === type);
  if (off) throw new ActionError('unavailable', off.reason);
  const metas = await previewCatalog({ ...sp, profile, ...resolved }, type, id, limit, previewViewer(viewer));
  if (!metas) throw notFound();
  return metas;
}
