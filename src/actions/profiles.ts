// Profile actions shared by the editor API and MCP: read as the editor shows it, save (with its file), create,
// restore a version.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from '../config.ts';
import { cacheDelete } from '../cache.ts';
import { resolveBuiltin } from '../catalogs/registry.ts';
import { buildCollections } from '../addon/manifest.ts';
import { log } from '../log.ts';
import { catalogKey } from '../profile/resolve.ts';
import { getProfileBySlug, loadProfile, parseProfile, saveProfile, slugify, type SavedProfile, type SaveOptions, type StoredProfile } from '../profile/store.ts';
import { ProfileError } from '../profile/validate.ts';
import { getVersion, type Author } from '../profile/versions.ts';
import { collectionsHash, collectionsServed } from '../status.ts';
import type { Kind, Profile } from '../types.ts';
import { ActionError, notFound } from './errors.ts';

/** Starter profile offered by the setup wizard (examples/profile.json, also in the Docker image). */
export const EXAMPLE = fileURLToPath(new URL('../../examples/profile.json', import.meta.url));

export function requireProfile(slug: string): StoredProfile {
  const sp = getProfileBySlug(slug);
  if (!sp) throw notFound();
  return sp;
}

/** The file a profile was loaded from (<data>/profiles/<name>.json), if any. */
export function profileFile(slug: string): string | undefined {
  const dir = path.join(config.dataDir, 'profiles');
  if (!fs.existsSync(dir)) return undefined;
  const f = fs.readdirSync(dir).find((f) => f.endsWith('.json') && slugify(path.basename(f, '.json')) === slug);
  return f && path.join(dir, f);
}

/**
 * Profile files are loaded at every start and would overwrite what the editor saved: the editor writes the file
 * too, with the token, so the files alone are a full backup (the install address survives a lost database).
 */
function writeProfileFile(slug: string, profile: Profile, token: string): void {
  const dir = path.join(config.dataDir, 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  const file = profileFile(slug) ?? path.join(dir, `${slug}.json`);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ token, ...profile }, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function writeFileLogged(slug: string, profile: Profile, token: string): void {
  try {
    writeProfileFile(slug, profile, token);
  } catch (e) {
    log.error(`profile file for "${slug}" not written`, e);
  }
}

/** When collections.json was last fetched, and whether the collections changed since. */
export function collectionsSync(slug: string, token: string): { at: number; current: boolean } | null {
  const served = collectionsServed(slug);
  const lp = loadProfile(token);
  if (!served || !lp) return null;
  return { at: served.at, current: served.hash === collectionsHash(buildCollections(lp)) };
}

/** Where each catalog is used in the collections: "Collection › Folder". */
function usage(profile: Profile): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const c of profile.collections ?? []) {
    for (const f of c.folders) {
      for (const s of f.catalogSources) {
        const k = catalogKey(s.type as Kind, s.catalogId);
        out.set(k, [...(out.get(k) ?? []), `${c.title} › ${f.title}`]);
      }
    }
  }
  return out;
}

export interface EditorRow {
  id: string;
  type: Kind;
  name: string;
  kind: string;
  available: boolean;
  reason?: string;
  usedIn: string[];
}

/** Declared catalogs as the editor shows them: resolved name and source, or why they are off. */
export function editorRows(slug: string): EditorRow[] | undefined {
  const sp = getProfileBySlug(slug);
  if (!sp) return undefined;
  const lp = loadProfile(sp.token)!;
  const used = usage(sp.profile);
  return sp.profile.catalogs.map((def) => {
    const r = lp.byKey.get(catalogKey(def.type, def.id));
    const off = lp.unavailable.find((u) => u.id === def.id && u.type === def.type);
    return {
      id: def.id,
      type: def.type,
      name: r?.name || def.name || def.id,
      // An unavailable predefined catalog still has a known source (e.g. Trakt without its key).
      kind: r?.source.kind ?? (def.source.kind === 'builtin' ? resolveBuiltin(def.id, sp.profile.language)?.source.kind : undefined) ?? def.source.kind,
      available: Boolean(r),
      ...(off ? { reason: off.reason } : {}),
      usedIn: used.get(catalogKey(def.type, def.id)) ?? [],
    };
  });
}

/** parseProfile with its validation error as an ActionError. */
export function parseOrInvalid(input: unknown, opts?: { name?: string; region?: string }): Profile {
  try {
    return parseProfile(input, opts);
  } catch (e) {
    if (e instanceof ProfileError) throw new ActionError('invalid', e.message);
    throw e;
  }
}

export interface SaveRequest extends SaveOptions {
  author: Author;
  /**
   * The updatedAt the change was made on: a different stored one means someone else saved in between (two tabs,
   * the editor and an AI). Left out by callers that read and save without awaiting (MCP edits).
   */
  expect?: unknown;
}

/** Validate and save a whole profile, and its file. */
export function saveProfileAction(slug: string, input: unknown, req: SaveRequest): SavedProfile {
  const sp = requireProfile(slug);
  if ('expect' in req && req.expect !== sp.updatedAt) throw new ActionError('conflict', 'changed');
  const profile = parseOrInvalid(input);
  const saved = saveProfile(sp.slug, profile, sp.token, req);
  writeFileLogged(sp.slug, profile, sp.token);
  log.info(`profile "${sp.slug}" saved (${req.author})`);
  return saved;
}

/** Save an earlier version as the current profile. The replaced one becomes a version too: a restore can be undone. */
export function restoreVersionAction(slug: string, id: number, req: SaveRequest): SavedProfile {
  const sp = requireProfile(slug);
  const v = getVersion(sp.slug, id);
  if (!v) throw notFound('version not found');
  return saveProfileAction(sp.slug, v.profile, { ...req, restore: true, note: `restored version ${id}` });
}

export interface CreateRequest {
  name?: unknown;
  language?: unknown;
  region?: unknown;
  /** A JSON profile (ours or an Xperience export). */
  data?: unknown;
  /** Start from examples/profile.json. */
  example?: unknown;
  /** Replace an existing profile with the same slug (its token, and so its install URL, stays the same). */
  replace?: unknown;
}

/** New profile: empty, the starter example, or from a JSON profile. */
export function createProfileAction(b: CreateRequest, author: Author): SavedProfile & { replaced: boolean } {
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  let profile: Profile;
  if (b.example === true) {
    const ex = JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')) as Record<string, unknown>;
    profile = parseOrInvalid({ ...ex, name: name || ex.name, language: b.language ?? ex.language, region: b.region ?? ex.region });
  } else profile = b.data !== undefined
    ? parseOrInvalid(b.data, { ...(name ? { name } : {}), ...(typeof b.region === 'string' ? { region: b.region } : {}) })
    : parseOrInvalid({ name, language: b.language, region: b.region, catalogs: [] });
  const slug = slugify(profile.name);
  const existing = getProfileBySlug(slug);
  if (existing && b.replace !== true) throw new ActionError('conflict', 'exists', { slug });
  const saved = saveProfile(slug, profile, undefined, { author });
  cacheDelete(`cat:${slug}:`);
  writeFileLogged(slug, profile, saved.token);
  log.info(`profile "${slug}" ${existing ? 'replaced' : 'created'} (${author})`);
  return { ...saved, replaced: Boolean(existing) };
}
