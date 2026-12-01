// Version history of the profiles: every save that changes a profile keeps the previous one, so any change (the
// editor's, a file's, an AI's) can be undone. The AI's saves close together form one version: "go back" undoes a
// whole chat request at once.
import { getDb } from '../db.ts';
import type { Profile } from '../types.ts';

export type Author = 'editor' | 'ai' | 'file' | 'import' | 'cli';
export const AUTHORS: readonly Author[] = ['editor', 'ai', 'file', 'import', 'cli'];

/** Versions kept per profile. */
export const MAX_VERSIONS = 50;
/** AI saves within this time of the previous AI save join its version. */
export const AI_GROUP_MS = 10 * 60_000;

interface Notes { notes: string[]; restore?: boolean }

interface VersionRow {
  id: number;
  slug: string;
  json: string;
  saved_at: number;
  author: string;
  replaced_at: number;
  replaced_by: string;
  notes: string | null;
}

export interface VersionInfo {
  id: number;
  /** When this version had been saved, and by whom. */
  savedAt: number;
  author: Author;
  /** When it was replaced, and by whom. */
  replacedAt: number;
  replacedBy: Author;
  summary: { rows: number; collections: number };
  /** AI changes made after this version (one group), in order. */
  changes: number;
  notes: string[];
  /** Replaced by restoring another version. */
  restore: boolean;
}

const parseNotes = (s: string | null): Notes => {
  try {
    const n = s ? (JSON.parse(s) as Partial<Notes>) : {};
    return { notes: Array.isArray(n.notes) ? n.notes.filter((x) => typeof x === 'string') : [], ...(n.restore ? { restore: true } : {}) };
  } catch {
    return { notes: [] };
  }
};

const asAuthor = (s: string): Author => (AUTHORS.includes(s as Author) ? (s as Author) : 'cli');

export interface Replacing {
  slug: string;
  /** The stored profile being replaced. */
  json: string;
  savedAt: number;
  author: Author;
}

/**
 * Called by saveProfile, in its transaction, when a profile's JSON changes. `by` replaces `prev` at `now`. Returns the
 * ID of the version that undoes this save (the group's one when the save joins an AI group).
 */
export function recordVersion(prev: Replacing, by: Author, now: number, opts: { note?: string; restore?: boolean } = {}): number {
  const db = getDb();
  const last = db.prepare('SELECT * FROM profile_versions WHERE slug = ? ORDER BY id DESC LIMIT 1').get(prev.slug) as VersionRow | undefined;
  // AI after AI, close in time, and the group was not closed by a restore: same version, one more note.
  if (by === 'ai' && !opts.restore && prev.author === 'ai' && now - prev.savedAt < AI_GROUP_MS && last && last.replaced_by === 'ai') {
    const n = parseNotes(last.notes);
    if (!n.restore) {
      n.notes.push(opts.note ?? 'edit');
      db.prepare('UPDATE profile_versions SET notes = ? WHERE id = ?').run(JSON.stringify(n), last.id);
      return last.id;
    }
  }
  const notes: Notes = { notes: by === 'ai' && !opts.restore ? [opts.note ?? 'edit'] : [], ...(opts.restore ? { restore: true } : {}) };
  const id = Number(db.prepare(
    'INSERT INTO profile_versions (slug, json, saved_at, author, replaced_at, replaced_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(prev.slug, prev.json, prev.savedAt, prev.author, now, by, JSON.stringify(notes)).lastInsertRowid);
  db.prepare(
    'DELETE FROM profile_versions WHERE slug = ? AND id NOT IN (SELECT id FROM profile_versions WHERE slug = ? ORDER BY id DESC LIMIT ?)',
  ).run(prev.slug, prev.slug, MAX_VERSIONS);
  return id;
}

function info(r: VersionRow): VersionInfo {
  let summary = { rows: 0, collections: 0 };
  try {
    const p = JSON.parse(r.json) as Partial<Profile>;
    summary = { rows: p.catalogs?.length ?? 0, collections: p.collections?.length ?? 0 };
  } catch {
    // Unreadable copy: listed with empty counts.
  }
  const n = parseNotes(r.notes);
  return {
    id: r.id,
    savedAt: r.saved_at,
    author: asAuthor(r.author),
    replacedAt: r.replaced_at,
    replacedBy: asAuthor(r.replaced_by),
    summary,
    changes: n.notes.length,
    notes: n.notes,
    restore: Boolean(n.restore),
  };
}

/** Versions of a profile, newest first. */
export function listVersions(slug: string): VersionInfo[] {
  return (getDb().prepare('SELECT * FROM profile_versions WHERE slug = ? ORDER BY id DESC').all(slug) as VersionRow[]).map(info);
}

/** One version with its profile, or undefined. */
export function getVersion(slug: string, id: number): (VersionInfo & { profile: unknown }) | undefined {
  const r = getDb().prepare('SELECT * FROM profile_versions WHERE slug = ? AND id = ?').get(slug, id) as VersionRow | undefined;
  return r && { ...info(r), profile: JSON.parse(r.json) as unknown };
}

export function deleteVersions(slug: string): void {
  getDb().prepare('DELETE FROM profile_versions WHERE slug = ?').run(slug);
}
