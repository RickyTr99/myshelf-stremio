import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { getProfileBySlug, saveProfile } from '../src/profile/store.ts';
import { buildServer } from '../src/server.ts';
import type { Profile } from '../src/types.ts';

const profile: Profile = {
  name: 'Editor',
  language: 'en-US',
  region: 'US',
  catalogs: [
    { id: 'a_movies', type: 'movie', name: 'A', source: { kind: 'tmdb', path: '/movie/popular' } },
    { id: 'b_series', type: 'series', name: 'B', source: { kind: 'tmdb', path: '/tv/popular' } },
    { id: 'trakt_most_watched_movies', type: 'movie', name: 'Trakt', source: { kind: 'builtin' } },
  ],
};

async function login(app: ReturnType<typeof buildServer>, password = 'test-password') {
  return app.inject({ method: 'POST', url: '/api/login', payload: { password } });
}

test('editor API needs a session', async () => {
  const app = buildServer();
  assert.equal((await app.inject('/api/profiles')).statusCode, 401);
  assert.deepEqual((await app.inject('/api/session')).json(), { enabled: true, authenticated: false });

  const bad = await login(app, 'nope');
  assert.equal(bad.statusCode, 401);
  assert.equal(bad.headers['set-cookie'], undefined);

  const ok = await login(app);
  assert.equal(ok.statusCode, 200);
  const cookie = String(ok.headers['set-cookie']).split(';')[0]!;
  assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie } })).statusCode, 200);
  // A forged or expired cookie is refused.
  const forged = cookie.replace(/=\d+\./, `=${Date.now() + 1e9}.`);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie: forged } })).statusCode, 401);
  // The editor API is same-origin: no CORS header, unlike the addon routes.
  assert.equal((await app.inject({ url: '/api/session' })).headers['access-control-allow-origin'], undefined);
  assert.equal((await app.inject({ url: '/health' })).headers['access-control-allow-origin'], '*');
});

test('editor reads, reorders and saves a profile, also in its file', async () => {
  const dir = path.join(config.dataDir, 'profiles');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Editor.json');
  fs.writeFileSync(file, JSON.stringify({ token: 'tok_editor_test_123456', ...profile }));
  saveProfile('editor', profile, 'tok_editor_test_123456');

  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const get = await app.inject({ url: '/api/profiles/editor', headers: { cookie } });
  assert.equal(get.statusCode, 200);
  const d = get.json();
  assert.deepEqual(d.rows.map((r: { id: string; available: boolean }) => [r.id, r.available]), [
    ['a_movies', true], ['b_series', true], ['trakt_most_watched_movies', false],
  ]);
  assert.equal(d.rows[2].reason, 'TRAKT_CLIENT_ID missing');
  assert.equal(d.rows[2].kind, 'trakt');

  const catalogs = [{ ...d.profile.catalogs[1], home: false }, d.profile.catalogs[0], d.profile.catalogs[2]];
  const put = await app.inject({ method: 'PUT', url: '/api/profiles/editor', headers: { cookie }, payload: { profile: { ...d.profile, catalogs }, updatedAt: d.updatedAt } });
  assert.equal(put.statusCode, 200);
  assert.deepEqual(getProfileBySlug('editor')!.profile.catalogs.map((c) => [c.id, c.home]), [['b_series', false], ['a_movies', undefined], ['trakt_most_watched_movies', undefined]]);
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.token, 'tok_editor_test_123456');
  assert.equal(onDisk.catalogs[0].id, 'b_series');

  // Saving again with the old updatedAt: someone else saved in between.
  const stale = await app.inject({ method: 'PUT', url: '/api/profiles/editor', headers: { cookie }, payload: { profile: d.profile, updatedAt: d.updatedAt } });
  assert.equal(stale.statusCode, 409);
  // Invalid profile: refused with the reason.
  const fresh = getProfileBySlug('editor')!;
  const invalid = await app.inject({ method: 'PUT', url: '/api/profiles/editor', headers: { cookie }, payload: { profile: { ...d.profile, name: '' }, updatedAt: fresh.updatedAt } });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json().error, /name/);
});

test('preview returns the first posters in a small size', async () => {
  saveProfile('preview', profile, 'tok_preview_test_123456');
  const f = stubFetch((url) => {
    if (url.pathname === '/3/movie/popular') return { results: [{ id: 1, title: 'One', poster_path: '/p1.jpg', release_date: '2020-01-01' }], total_pages: 1 };
    if (url.pathname === '/3/movie/1') return { id: 1, title: 'One', poster_path: '/p1.jpg', release_date: '2020-01-01', external_ids: { imdb_id: 'tt1' }, images: { logos: [] } };
    return { results: [] };
  });
  try {
    const app = buildServer();
    const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
    const r = await app.inject({ url: '/api/profiles/preview/preview/movie/a_movies', headers: { cookie } });
    assert.equal(r.statusCode, 200);
    const metas = r.json().metas;
    assert.equal(metas[0].name, 'One');
    assert.match(metas[0].poster, /\/t\/p\/w185\/p1\.jpg$/);
    assert.equal((await app.inject({ url: '/api/profiles/preview/preview/movie/nope_movies', headers: { cookie } })).statusCode, 404);
  } finally {
    f.restore();
  }
});

test('editor pages fall back to index.html, unknown assets are 404', async () => {
  const app = buildServer();
  const page = await app.inject('/ui/home');
  if (page.statusCode === 503) return; // editor not built in this checkout
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-type'] as string, /text\/html/);
  assert.match(page.headers['content-security-policy'] as string, /default-src 'self'/);
  assert.equal((await app.inject('/ui/assets/missing.js')).statusCode, 404);
  assert.equal((await app.inject('/ui/..%2f..%2fpackage.json')).statusCode, 200); // served as index.html, not the file
  assert.doesNotMatch((await app.inject('/ui/..%2f..%2fpackage.json')).body, /"dependencies"/);
  const root = await app.inject('/ui');
  assert.ok([200, 301, 302].includes(root.statusCode));
});
