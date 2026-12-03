// Viewers: one opaque ID per Nuvio profile ({linked account, profile number}), put in the addon URL that MyShelf
// installs on that profile (`/<token>/v/<viewer>/manifest.json`). The ID says nothing about the account: the mapping
// stays in the database.
import crypto from 'node:crypto';
import { getDb } from '../db.ts';

export interface Viewer { id: string; account: string; profile: number; seenAt?: number }

interface Row { id: string; account: string; profile: number; seen_at: number | null }
const toViewer = (r: Row): Viewer => ({ id: r.id, account: r.account, profile: r.profile, ...(r.seen_at ? { seenAt: r.seen_at } : {}) });

export const VIEWER_ID = /^[A-Za-z0-9_-]{16}$/;

/** The viewer of a Nuvio profile, created the first time. */
export function viewerFor(account: string, profile: number): string {
  const db = getDb();
  const row = db.prepare('SELECT id FROM viewers WHERE account = ? AND profile = ?').get(account, profile) as { id: string } | undefined;
  if (row) return row.id;
  const id = crypto.randomBytes(12).toString('base64url');
  db.prepare('INSERT INTO viewers (id, account, profile, created_at) VALUES (?, ?, ?, ?)').run(id, account, profile, Date.now());
  return id;
}

export function getViewer(id: string): Viewer | undefined {
  if (!VIEWER_ID.test(id)) return undefined;
  const row = getDb().prepare('SELECT id, account, profile, seen_at FROM viewers WHERE id = ?').get(id) as Row | undefined;
  return row && toViewer(row);
}

export function listViewers(): Viewer[] {
  return (getDb().prepare('SELECT id, account, profile, seen_at FROM viewers ORDER BY account, profile').all() as Row[]).map(toViewer);
}

/** Viewers whose app asked for a row in the last `days` days. */
export function activeViewers(days = 7, now = Date.now()): Viewer[] {
  return (getDb().prepare('SELECT id, account, profile, seen_at FROM viewers WHERE seen_at >= ? ORDER BY seen_at DESC').all(now - days * 86400_000) as Row[]).map(toViewer);
}

// Written at most every 10 minutes per viewer.
const lastTouch = new Map<string, number>();
export function touchViewer(id: string, now = Date.now()): void {
  if (now - (lastTouch.get(id) ?? 0) < 600_000) return;
  lastTouch.set(id, now);
  getDb().prepare('UPDATE viewers SET seen_at = ? WHERE id = ?').run(now, id);
}

/** An unlinked account takes its viewers with it (their URLs then serve the shared rows only). */
export function deleteViewers(account: string): number {
  return getDb().prepare('DELETE FROM viewers WHERE account = ?').run(account).changes;
}
