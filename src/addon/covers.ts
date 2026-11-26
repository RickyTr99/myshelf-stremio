// Covers for collection folders that have none: each folder takes an image of the first title of its catalogs (a
// different one per folder), linked straight from TMDB's image server and left as it is: TMDB's terms forbid
// derivative images and using TMDB as an image host, so nothing is drawn or served by MyShelf. Portrait folders get
// the poster, the others the backdrop; Nuvio shows the folder title. Users can set their own image per folder.
// Computed once per profile version, kept in the cache, and pre-computed at startup because a cold run reads one
// page of every catalog in the collections.
import fs from 'node:fs';
import path from 'node:path';
import { cached, cacheGet } from '../cache.ts';
import { config } from '../config.ts';
import { log } from '../log.ts';
import type { LoadedProfile } from '../profile/store.ts';
import type { NuvioFolder } from '../types.ts';
import { mapLimit } from '../util/async.ts';
import { getCatalog } from './catalog.ts';

export interface Cover {
  /** TMDB image URL. */
  cover: string;
  hero?: string;
}
export type Covers = Record<string, Cover>;

const TTL = 7 * 86400;

const hasImage = (f: NuvioFolder) => !!(f.coverImageUrl || f.customCoverImageUrl || f.coverEmoji);
// Nuvio's tile shapes: POSTER, LANDSCAPE, SQUARE (its default when the field is missing).
const portrait = (f: NuvioFolder) => typeof f.tileShape === 'string' && /POSTER|PORTRAIT/i.test(f.tileShape);
/** Bump to recompute cached covers. */
const COVERS_VERSION = 5;
const coversKey = (p: LoadedProfile) => `cov:${COVERS_VERSION}:${p.slug}:${p.updatedAt}`;

/** Earlier versions drew covers into <data>/covers: remove them (TMDB derivative images, see above). */
export function removeDrawnCovers(): void {
  const dir = path.join(config.dataDir, 'covers');
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    log.info('covers: removed the covers drawn by earlier versions');
  }
}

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
  folders.forEach((f, i) => {
    const pick = picks[i];
    if (!pick) return;
    if (portrait(f) || !pick.background) out[f.id] = { cover: pick.poster!, ...(pick.background ? { hero: pick.background } : {}) };
    else out[f.id] = { cover: pick.background.replace('/w1280/', '/w780/'), hero: pick.background };
  });
  return out;
}

export function folderCovers(p: LoadedProfile): Promise<Covers> {
  return cached<Covers>(coversKey(p), { ttl: TTL, swr: 4, reject: (v) => Object.keys(v).length === 0 }, () => compute(p));
}

/** Covers already computed, or wait at most `waitMs` for them (an empty map if they are not ready). */
export async function folderCoversQuick(p: LoadedProfile, waitMs = 15_000): Promise<Covers> {
  const hit = cacheGet<Covers>(coversKey(p));
  const running = folderCovers(p).catch((e) => {
    log.warn(`covers for "${p.slug}" failed`, e);
    return {} as Covers;
  });
  if (hit) return hit.value;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<Covers>((r) => (timer = setTimeout(() => r({}), waitMs)));
  try {
    return await Promise.race([running, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Fill folders without an image with the computed covers (the folder title stays visible). */
export function applyCovers<T extends { folders: NuvioFolder[] }>(cols: T[], covers: Covers): T[] {
  return cols.map((col) => ({
    ...col,
    folders: col.folders.map((f) => {
      const c = covers[f.id];
      if (!c || hasImage(f)) return f;
      return { ...f, coverImageUrl: c.cover, ...(c.hero && !f.heroBackdropUrl ? { heroBackdropUrl: c.hero } : {}), hideTitle: false };
    }),
  }));
}
