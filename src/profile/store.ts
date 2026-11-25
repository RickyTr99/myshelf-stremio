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
import { importXperience, isXperienceExport } from './xperience.ts';

export interface StoredProfile {
  slug: string;
  token: string;
  profile: Profile;
  updatedAt: number;
}

export interface LoadedProfile extends StoredProfile, ResolvedProfile {}

interface Row { slug: string; token: string; json: string; updated_at: number }

const loaded = new Map<string, LoadedProfile>();

export function slugify(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'profile';
}

function fromRow(r: Row): StoredProfile {
  return { slug: r.slug, token: r.token, profile: JSON.parse(r.json) as Profile, updatedAt: r.updated_at };
}

/** Accept our own format or an Xperience export. */
export function parseProfile(input: unknown, opts: { name?: string; region?: string } = {}): Profile {
  if (isXperienceExport(input)) return validateProfile(importXperience(input, opts));
  const p = validateProfile(input);
  return opts.name ? { ...p, name: opts.name } : p;
}

export function saveProfile(slug: string, profile: Profile, token?: string): StoredProfile {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM profiles WHERE slug = ?').get(slug) as Row | undefined;
  const tok = token || existing?.token || crypto.randomBytes(18).toString('base64url');
  const json = JSON.stringify(profile);
  // Keep updated_at when nothing changed, so the manifest version stays the same.
  const now = existing && existing.json === json && existing.token === tok ? existing.updated_at : Date.now();
  db.prepare(
    'INSERT INTO profiles (slug, token, json, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET token = excluded.token, json = excluded.json, updated_at = excluded.updated_at',
  ).run(slug, tok, json, now);
  if (existing) loaded.delete(existing.token);
  loaded.delete(tok);
  return { slug, token: tok, profile, updatedAt: now };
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
      out.push(saveProfile(slug, parseProfile(raw), token));
    } catch (e) {
      log.error(`profile file ${f} not loaded`, e);
    }
  }
  return out;
}

export function installUrl(token: string, base = config.baseUrl): string {
  return `${base || `http://localhost:${config.port}`}/${token}/manifest.json`;
}
