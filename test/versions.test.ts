import './helpers.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { restoreVersionAction, saveProfileAction } from '../src/actions/profiles.ts';
import { ActionError } from '../src/actions/errors.ts';
import { config } from '../src/config.ts';
import { getDb } from '../src/db.ts';
import { deleteProfile, getProfileBySlug, loadProfilesDir, saveProfile } from '../src/profile/store.ts';
import { AI_GROUP_MS, MAX_VERSIONS, listVersions } from '../src/profile/versions.ts';
import type { Profile } from '../src/types.ts';

const profile = (name: string, rows = 1): Profile => ({
  name,
  language: 'en-US',
  region: 'US',
  catalogs: Array.from({ length: rows }, (_, i) => ({ id: `r${i}`, type: 'movie' as const, name: `R${i}`, source: { kind: 'tmdb' as const, path: '/movie/popular' } })),
});

/** Make the last save look older (the AI grouping window is measured from it). */
const age = (slug: string, ms: number) => getDb().prepare('UPDATE profiles SET updated_at = updated_at - ? WHERE slug = ?').run(ms, slug);

test('versions: only a changed JSON makes a version, with who saved and who replaced', () => {
  saveProfile('v1', profile('A'), undefined, { author: 'editor' });
  saveProfile('v1', profile('A'), undefined, { author: 'file' });
  assert.equal(listVersions('v1').length, 0);
  assert.equal(getProfileBySlug('v1')!.author, 'editor');
  const s = saveProfile('v1', profile('A', 2), undefined, { author: 'file' });
  const [v] = listVersions('v1');
  assert.equal(s.version, v!.id);
  assert.equal(v!.author, 'editor');
  assert.equal(v!.replacedBy, 'file');
  assert.deepEqual(v!.summary, { rows: 1, collections: 0 });
  assert.equal(getProfileBySlug('v1')!.author, 'file');
});

test('versions: at most 50 per profile, newest kept', () => {
  for (let i = 0; i < MAX_VERSIONS + 5; i++) saveProfile('v2', profile(`N${i}`), undefined, { author: 'editor' });
  const list = listVersions('v2');
  assert.equal(list.length, MAX_VERSIONS);
  assert.ok(list[0]!.id > list[1]!.id);
});

test('versions: AI saves within 10 minutes form one version, not after the editor nor later', () => {
  saveProfile('v3', profile('B'), undefined, { author: 'editor' });
  const a = saveProfile('v3', profile('B', 2), undefined, { author: 'ai', note: 'added R1' });
  const b = saveProfile('v3', profile('B', 3), undefined, { author: 'ai', note: 'added R2' });
  assert.equal(a.version, b.version);
  let list = listVersions('v3');
  assert.equal(list.length, 1);
  assert.deepEqual(list[0]!.notes, ['added R1', 'added R2']);
  assert.equal(list[0]!.changes, 2);
  assert.equal(list[0]!.summary.rows, 1);
  // Later than the window: a new version.
  age('v3', AI_GROUP_MS + 1000);
  const c = saveProfile('v3', profile('B', 4), undefined, { author: 'ai', note: 'added R3' });
  assert.notEqual(c.version, b.version);
  // The editor in between closes the group.
  saveProfile('v3', profile('B', 5), undefined, { author: 'editor' });
  const d = saveProfile('v3', profile('B', 6), undefined, { author: 'ai' });
  list = listVersions('v3');
  assert.equal(list.length, 4);
  assert.equal(list[0]!.id, d.version);
  assert.equal(list[0]!.author, 'editor');
});

test('versions: a restore is a version too, and closes the AI group', () => {
  saveProfile('v4', profile('C'), undefined, { author: 'editor' });
  const first = saveProfileAction('v4', profile('C', 2), { author: 'ai', note: 'x' });
  saveProfileAction('v4', profile('C', 3), { author: 'ai', note: 'y' });
  const r = restoreVersionAction('v4', first.version!, { author: 'ai' });
  assert.equal(getProfileBySlug('v4')!.profile.catalogs.length, 1);
  assert.notEqual(r.version, first.version);
  assert.equal(listVersions('v4')[0]!.restore, true);
  assert.equal(listVersions('v4')[0]!.summary.rows, 3);
  // The next AI edit is its own version: undoing it goes back to the restored profile.
  const next = saveProfileAction('v4', profile('C', 4), { author: 'ai', note: 'z' });
  assert.notEqual(next.version, r.version);
  restoreVersionAction('v4', next.version!, { author: 'editor' });
  assert.equal(getProfileBySlug('v4')!.profile.catalogs.length, 1);
  // The file follows the database.
  const file = JSON.parse(fs.readFileSync(path.join(config.dataDir, 'profiles', 'v4.json'), 'utf8')) as Profile;
  assert.equal(file.catalogs.length, 1);
});

test('versions: the editor\'s save checks updatedAt; unknown version is not found', () => {
  const s = saveProfile('v5', profile('D'), undefined, { author: 'editor' });
  assert.throws(() => saveProfileAction('v5', profile('D', 2), { author: 'editor', expect: s.updatedAt - 1 }), (e: unknown) => e instanceof ActionError && e.code === 'conflict');
  assert.throws(() => saveProfileAction('v5', { name: '' }, { author: 'editor', expect: s.updatedAt }), (e: unknown) => e instanceof ActionError && e.code === 'invalid');
  assert.throws(() => restoreVersionAction('v5', 999999, { author: 'editor' }), (e: unknown) => e instanceof ActionError && e.code === 'not_found');
});

test('versions: profile files reloaded unchanged at start make none; deleting a profile drops its versions', () => {
  const dir = path.join(config.dataDir, 'profiles-versions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'v6.json'), JSON.stringify(profile('E')));
  loadProfilesDir(dir);
  loadProfilesDir(dir);
  assert.equal(listVersions('v6').length, 0);
  saveProfile('v6', profile('E', 2), undefined, { author: 'editor' });
  loadProfilesDir(dir);
  assert.equal(listVersions('v6')[0]!.replacedBy, 'file');
  deleteProfile('v6');
  assert.equal(listVersions('v6').length, 0);
});
