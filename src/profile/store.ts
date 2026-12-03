// Profiles live in SQLite. Each one has a slug (its name in files and logs) and a secret token used in the
// addon URL. Profiles can also be dropped as JSON files in <data>/profiles/ and are loaded at startup.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.ts';
import { getDb } from '../db.ts';
import { log } from '../log.ts';
import type { Profile } from '../types.ts';
import { resolveProfile, type ResolvedProfile } from './resolve.ts';
import { validateProfile } from './validate.ts';
import { deleteVersions, recordVersion, type Author } from './versions.ts';
import { importXperience, isXperienceExport } from './xperience.ts';

export interface StoredProfile {
  slug: string;
  token: string;
  profile: Profile;
  updatedAt: number;
  /** Who saved it last. */
  author: Author;
}

export interface SaveOptions {
  author?: Author;
  /** What changed, for the version list (AI saves). */
  note?: string;
  /** Restoring a version: never joins an AI group. */
  restore?: boolean;
}

export interface SavedProfile extends StoredProfile {
  /** The version that undoes this save (none when nothing changed). */
  version?: number;
}

export interface LoadedProfile extends StoredProfile, ResolvedProfile {}

interface Row { slug: string; token: string; json: string; updated_at: number; author: string }

const loaded = new Map<string, LoadedProfile>();

export function slugify(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
}

function fromRow(r: Row): StoredProfile {
  return { slug: r.slug, token: r.token, profile: JSON.parse(r.json) as Profile, updatedAt: r.updated_at, author: r.author as Author };
}

/** Accept our own format or an Xperience export. */
export function parseProfile(input: unknown, opts: { name?: string; region?: string } = {}): Profile {
  if (isXperienceExport(input)) return validateProfile(importXperience(input, opts));
  const p = validateProfile(input);
  return opts.name ? { ...p, name: opts.name } : p;
}

/**
 * Store a profile. When its JSON changes, the previous one goes to the version history (src/profile/versions.ts).
 * Synchronous: callers that read, change and save without awaiting in between can't overwrite each other.
 */
export function saveProfile(slug: string, profile: Profile, token?: string, opts: SaveOptions = {}): SavedProfile {
  const db = getDb();
  const author = opts.author ?? 'cli';
  return db.transaction((): SavedProfile => {
    const existing = db.prepare('SELECT * FROM profiles WHERE slug = ?').get(slug) as Row | undefined;
    const tok = token || existing?.token || crypto.randomBytes(18).toString('base64url');
    const json = JSON.stringify(profile);
    const same = existing?.json === json;
    // Keep updated_at when nothing changed, so the manifest version stays the same.
    const now = existing && same && existing.token === tok ? existing.updated_at : Math.max(Date.now(), (existing?.updated_at ?? 0) + 1);
    const version = existing && !same
      ? recordVersion({ slug, json: existing.json, savedAt: existing.updated_at, author: existing.author as Author }, author, now, opts)
      : undefined;
    // Same JSON: the last author stays (a file reloaded at start is not a new save).
    const by = same ? (existing.author as Author) : author;
    db.prepare(
      'INSERT INTO profiles (slug, token, json, updated_at, author) VALUES (?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET token = excluded.token, json = excluded.json, updated_at = excluded.updated_at, author = excluded.author',
    ).run(slug, tok, json, now, by);
    if (existing) loaded.delete(existing.token);
    loaded.delete(tok);
    return { slug, token: tok, profile, updatedAt: now, author: by, ...(version != null ? { version } : {}) };
  })();
}

/** Resolve every profile again on next use (the available catalogs depend on the API keys). */
export function forgetLoaded(): void {
  loaded.clear();
}

export function listProfiles(): StoredProfile[] {
  return (getDb().prepare('SELECT * FROM profiles ORDER BY slug').all() as Row[]).map(fromRow);
}

export function getProfileBySlug(slug: string): StoredProfile | undefined {
  const r = getDb().prepare('SELECT * FROM profiles WHERE slug = ?').get(slug) as Row | undefined;
  return r && fromRow(r);
}

export function deleteProfile(slug: string): boolean {
  const p = getProfileBySlug(slug);
  if (p) loaded.delete(p.token);
  deleteVersions(slug);
  return getDb().prepare('DELETE FROM profiles WHERE slug = ?').run(slug).changes > 0;
}

export function loadProfile(token: string): LoadedProfile | undefined {
  const hit = loaded.get(token);
  if (hit) return hit;
  const r = getDb().prepare('SELECT * FROM profiles WHERE token = ?').get(token) as Row | undefined;
  if (!r) return undefined;
  const sp = fromRow(r);
  const lp: LoadedProfile = { ...sp, ...resolveProfile(sp.profile) };
  loaded.set(token, lp);
  return lp;
}

/** Load every <dir>/*.json profile (our format or an Xperience export). The file name is the slug. */
export function loadProfilesDir(dir = path.join(config.dataDir, 'profiles')): StoredProfile[] {
  if (!fs.existsSync(dir)) return [];
  const out: StoredProfile[] = [];
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const slug = slugify(path.basename(f, '.json'));
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as Record<string, unknown>;
      const token = typeof raw.token === 'string' && raw.token.length >= 16 ? raw.token : undefined;
      out.push(saveProfile(slug, parseProfile(raw), token, { author: 'file' }));
    } catch (e) {
      log.error(`profile file ${f} not loaded`, e);
    }
  }
  return out;
}

/** Addon URL; with `viewer`, the one installed on a single Nuvio profile (its "For you" rows). */
export function installUrl(token: string, base = config.baseUrl, viewer?: string): string {
  return `${base || `http://localhost:${config.port}`}/${token}${viewer ? `/v/${viewer}` : ''}/manifest.json`;
}
