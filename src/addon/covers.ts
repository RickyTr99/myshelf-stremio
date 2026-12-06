// Covers for collection folders that have none. Each folder takes the backdrop of the first title of its catalogs
// (a different one per folder) and MyShelf draws on it the logo of the studio/network, or the folder title
// (billboard.ts). If drawing fails, the plain TMDB backdrop is used. Portrait folders get the poster.
// Computed once per profile version, kept in the cache, and pre-computed at startup because a cold run reads one
// page of every catalog in the collections.
import fs from 'node:fs';
import path from 'node:path';
import { cached, cacheDelete, cacheGet, cacheSet } from '../cache.ts';
import { catalogBrand, sourceBrand } from '../catalogs/registry.ts';
import { log } from '../log.ts';
import type { LoadedProfile } from '../profile/store.ts';
import type { NuvioFolder } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { billboard, brandLogo, coversDir, STYLE } from './billboard.ts';
import { getCatalog } from './catalog.ts';

export interface Cover {
  /** Absolute URL, or a file name under /covers/ (drawn by MyShelf). */
  cover: string;
  hero?: string;
  /** The title is drawn on the cover. */
  titled?: boolean;
}
export type Covers = Record<string, Cover>;

const TTL = 7 * 86400;

const hasImage = (f: NuvioFolder) => !!(f.coverImageUrl || f.customCoverImageUrl || f.coverEmoji);
// Nuvio's tile shapes: POSTER, LANDSCAPE, SQUARE (its default when the field is missing).
const portrait = (f: NuvioFolder) => typeof f.tileShape === 'string' && /POSTER|PORTRAIT/i.test(f.tileShape);
const square = (f: NuvioFolder) => f.tileShape == null || f.tileShape === 'SQUARE';
const coversKey = (p: LoadedProfile) => `cov:${STYLE}:${p.slug}:${p.updatedAt}`;
// The profile's last computed covers, whatever its save: used while those of a new save are being drawn (any save,
// even of a setting, changes coversKey). Covers go by folder ID, so those of folders still there stay right.
const lastKey = (p: LoadedProfile) => `covlast:${STYLE}:${p.slug}`;

async function compute(p: LoadedProfile): Promise<Covers> {
  const folders = (p.profile.collections ?? []).flatMap((c) => c.folders ?? []).filter((f) => !hasImage(f));
  // First fetch the candidates in parallel (one catalog page each), then pick in order so images are not repeated.
  const candidates = await mapLimit(folders, 4, async (f) => {
    for (const s of f.catalogSources.slice(0, 2)) {
      if (!p.byKey.has(`${s.type}:${s.catalogId}`)) continue;
      const metas = await getCatalog(p, s.type, s.catalogId, {}).catch(() => undefined);
      if (metas?.length) return metas;
    }
    return [];
  });
  const used = new Set<string>();
  const picks = folders.map((f, i) => {
    const pick = candidates[i].find((m) => {
      const img = portrait(f) ? m.poster : m.background;
      return img && !used.has(img);
    });
    if (pick) used.add((portrait(f) ? pick.poster : pick.background)!);
    return pick;
  });

  const out: Covers = {};
  await mapLimit(folders, 3, async (f, i) => {
    const pick = picks[i];
    if (!pick) return;
    if (portrait(f) || !pick.background) {
      out[f.id] = { cover: pick.poster!, ...(pick.background ? { hero: pick.background } : {}) };
      return;
    }
    const plain: Cover = { cover: pick.background.replace('/w1280/', '/w780/'), hero: pick.background };
    try {
      // The first source whose studio/network has a usable logo on TMDB.
      let logoPath: string | undefined;
      const seen = new Set<string>();
      for (const s of f.catalogSources) {
        const brand = catalogBrand(s.catalogId) ?? sourceBrand(p.byKey.get(`${s.type}:${s.catalogId}`)?.source);
        if (!brand || seen.has(`${brand.kind}${brand.id}`)) continue;
        seen.add(`${brand.kind}${brand.id}`);
        if ((logoPath = await brandLogo(brand))) break;
      }
      out[f.id] = { cover: await billboard({ backdrop: pick.background, title: f.title, logoPath, square: square(f) }), hero: pick.background, titled: true };
    } catch (e) {
      log.warn(`cover for folder "${f.title}" not drawn`, e);
      out[f.id] = plain;
    }
  });
  return out;
}

/** Drawn files of a cached cover map that no longer exist (pruned after 6 months, or the folder was cleared). */
const missingFiles = (c: Covers) => Object.values(c).some((x) => !/^https?:/.test(x.cover) && !fs.existsSync(path.join(coversDir(), x.cover)));

export function folderCovers(p: LoadedProfile): Promise<Covers> {
  const hit = cacheGet<Covers>(coversKey(p));
  if (hit && missingFiles(hit.value)) cacheDelete(coversKey(p));
  return cached<Covers>(coversKey(p), { ttl: TTL, swr: 4, reject: (v) => Object.keys(v).length === 0 }, async () => {
    const v = await compute(p);
    if (Object.keys(v).length) cacheSet(lastKey(p), v, TTL * 4);
    return v;
  });
}

/**
 * Covers already computed, or wait at most `waitMs` for them; not ready by then, those of the profile's previous save
 * (an empty map if there are none).
 */
export async function folderCoversQuick(p: LoadedProfile, waitMs = 15_000): Promise<Covers> {
  const running = folderCovers(p).catch((e) => {
    log.warn(`covers for "${p.slug}" failed`, e);
    return undefined;
  });
  const hit = cacheGet<Covers>(coversKey(p));
  if (hit) return hit.value;
  const last = cacheGet<Covers>(lastKey(p))?.value;
  const fallback = last && !missingFiles(last) ? last : {};
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<Covers>((r) => (timer = setTimeout(() => r(fallback), waitMs)));
  try {
    return (await Promise.race([running, timeout])) ?? fallback;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fill folders without an image with the computed covers. `base` is this server's public URL, for the covers
 * drawn by MyShelf. When the title is drawn on the cover it is hidden under the tile, as clients do for artwork.
 */
export function applyCovers<T extends { folders: NuvioFolder[] }>(cols: T[], covers: Covers, base: string): T[] {
  return cols.map((col) => ({
    ...col,
    folders: col.folders.map((f) => {
      const c = covers[f.id];
      if (!c || hasImage(f)) return f;
      const cover = /^https?:/.test(c.cover) ? c.cover : `${base}/covers/${c.cover}`;
      return { ...f, coverImageUrl: cover, ...(c.hero && !f.heroBackdropUrl ? { heroBackdropUrl: c.hero } : {}), hideTitle: !!c.titled };
    }),
  }));
}
