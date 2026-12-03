import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { config } from '../src/config.ts';
import { getDb } from '../src/db.ts';
import { getProfileBySlug, loadProfile, saveProfile } from '../src/profile/store.ts';
import { getKey, seedKeysFromEnv, setKey } from '../src/secrets.ts';
import { buildServer } from '../src/server.ts';
import { setupCode } from '../src/ui/auth.ts';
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

// The account is created once, by the first test that logs in (as the setup wizard does).
let account: Promise<unknown> | undefined;
async function login(app: ReturnType<typeof buildServer>, password = 'test-password', username = 'Admin') {
  account ??= app.inject({ method: 'POST', url: '/api/setup', payload: { code: setupCode().toLowerCase(), username: 'admin', password: 'test-password' } });
  await account;
  return app.inject({ method: 'POST', url: '/api/login', payload: { username, password } });
}

test('setup wizard creates the account once, then login needs username and password', async () => {
  const app = buildServer();
  assert.equal((await app.inject('/api/profiles')).statusCode, 401);
  assert.deepEqual((await app.inject('/api/session')).json(), { setup: true, authenticated: false });
  assert.equal((await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'a', password: 'b' } })).statusCode, 409);
  // Too short a password is refused, nothing is created.
  assert.equal((await app.inject({ method: 'POST', url: '/api/setup', payload: { code: setupCode(), username: 'admin', password: 'short' } })).statusCode, 400);
  // Without the setup code from the log, nobody can claim the server.
  assert.equal((await app.inject({ method: 'POST', url: '/api/setup', payload: { username: 'admin', password: 'test-password' } })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/setup', payload: { code: 'AAAA-AAAA-AAAA', username: 'admin', password: 'test-password' } })).statusCode, 403);
  assert.equal((await app.inject('/api/session')).json().setup, true);

  const setup = await login(app);
  assert.equal(setup.statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/api/setup', payload: { username: 'x', password: 'another-password' } })).statusCode, 409);
  assert.deepEqual((await app.inject('/api/session')).json(), { setup: false, authenticated: false });

  const bad = await login(app, 'nope');
  assert.equal(bad.statusCode, 401);
  assert.equal(bad.headers['set-cookie'], undefined);
  assert.equal((await login(app, 'test-password', 'someone')).statusCode, 401);

  const ok = await login(app);
  assert.equal(ok.statusCode, 200);
  const cookie = String(ok.headers['set-cookie']).split(';')[0]!;
  assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie } })).statusCode, 200);
  assert.deepEqual((await app.inject({ url: '/api/session', headers: { cookie } })).json(), { setup: false, authenticated: true, username: 'admin' });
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

test('editor lists the versions of a profile and restores one (with the updatedAt check)', async () => {
  saveProfile('versions', profile, 'tok_versions_test_123456', { author: 'editor' });
  saveProfile('versions', { ...profile, catalogs: profile.catalogs.slice(0, 1) }, undefined, { author: 'ai', note: 'removed rows' });
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const list = (await app.inject({ url: '/api/profiles/versions/versions', headers: { cookie } })).json();
  assert.equal(list.versions.length, 1);
  assert.equal(list.versions[0].replacedBy, 'ai');
  assert.deepEqual(list.versions[0].notes, ['removed rows']);
  const id = list.versions[0].id;
  assert.equal((await app.inject({ url: `/api/profiles/versions/versions/${id}`, headers: { cookie } })).json().profile.catalogs.length, 3);
  const stale = await app.inject({ method: 'POST', url: `/api/profiles/versions/versions/${id}/restore`, headers: { cookie }, payload: { updatedAt: 1 } });
  assert.equal(stale.statusCode, 409);
  const ok = await app.inject({ method: 'POST', url: `/api/profiles/versions/versions/${id}/restore`, headers: { cookie }, payload: { updatedAt: list.updatedAt } });
  assert.equal(ok.statusCode, 200);
  assert.equal(getProfileBySlug('versions')!.profile.catalogs.length, 3);
  assert.equal(getProfileBySlug('versions')!.author, 'editor');
  assert.equal((await app.inject({ url: '/api/profiles/versions/versions', headers: { cookie } })).json().versions.length, 2);
  assert.equal((await app.inject({ url: '/api/profiles/versions/versions/99999', headers: { cookie } })).statusCode, 404);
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

test('details page search: the profile search rows, or films and series rows with search turned off', async () => {
  saveProfile('finder', profile, 'tok_finder_test_1234567');
  saveProfile('finder-off', { ...profile, search: { enabled: false } }, 'tok_finder_off_test_1234567');
  const details: Record<string, object> = {
    '/3/movie/101': { id: 101, title: 'The Gentleman Bandit', poster_path: '/b.jpg', external_ids: { imdb_id: 'tt101' } },
    '/3/movie/102': { id: 102, title: 'The Gentleman', release_date: '2025-05-01', poster_path: '/g.jpg', external_ids: { imdb_id: 'tt102' } },
    '/3/tv/103': { id: 103, name: 'The Gentlemen', first_air_date: '2024-03-07', poster_path: '/s.jpg', external_ids: { imdb_id: 'tt103' } },
  };
  const f = stubFetch((url) => {
    if (details[url.pathname]) return { images: { logos: [] }, ...details[url.pathname] };
    if (url.pathname === '/3/search/movie' && url.searchParams.get('page') !== '2') {
      return { results: [
        { id: 101, title: 'The Gentleman Bandit', vote_count: 5, poster_path: '/b.jpg' },
        { id: 102, title: 'The Gentleman', release_date: '2025-05-01', vote_count: 150, popularity: 20, poster_path: '/g.jpg' },
      ] };
    }
    if (url.pathname === '/3/search/tv' && url.searchParams.get('page') !== '2') {
      return { results: [{ id: 103, name: 'The Gentlemen', first_air_date: '2024-03-07', vote_count: 900 }] };
    }
    return { results: [] };
  });
  try {
    const app = buildServer();
    const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
    const rows = async (slug: string) => (await app.inject({ url: `/api/profiles/${slug}/find?q=the%20gentleman`, headers: { cookie } })).json().rows as
      Array<{ name: string; type: string; items: Array<{ id: string; year?: string; poster?: string }> }>;
    const on = await rows('finder');
    assert.deepEqual(on.map((r) => `${r.type}:${r.items.map((x) => x.id).join(',')}`), ['movie:tt102,tt101', 'series:tt103']);
    assert.ok(on[0]!.name);
    assert.equal(on[0]!.items[0]!.year, '2025');
    const off = await rows('finder-off');
    assert.deepEqual(off.map((r) => `${r.type}:${r.items.map((x) => x.id).join(',')}`), ['movie:tmdb:102,tmdb:101', 'series:tmdb:103']);
    assert.match(off[0]!.items[0]!.poster!, /w185\/g\.jpg$/);
  } finally {
    f.restore();
  }
});

test('preview of an unsaved row uses the draft, and stores no last good response', async () => {
  saveProfile('draft', profile, 'tok_draft_test_1234567');
  const f = stubFetch((url) => {
    if (url.pathname === '/3/discover/movie') return { results: [{ id: 2, title: 'Two', poster_path: '/p2.jpg', release_date: '2021-01-01' }], total_pages: 1 };
    if (url.pathname === '/3/movie/2') return { id: 2, title: 'Two', poster_path: '/p2.jpg', release_date: '2021-01-01', external_ids: { imdb_id: 'tt2' }, images: { logos: [] } };
    return { results: [] };
  });
  try {
    const app = buildServer();
    const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
    const row = { id: 'new_movies', type: 'movie', name: 'New', source: { kind: 'tmdb', path: '/discover/movie', params: { with_genres: '28' } } };
    const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/profiles/draft/preview', headers: { cookie }, payload });
    const r = await post({ catalogs: [...profile.catalogs, row], type: 'movie', id: 'new_movies' });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().metas[0].name, 'Two');
    assert.ok(f.calls.some((c) => c.startsWith('/3/discover/movie?') && c.includes('with_genres=28')));
    assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM cache WHERE key LIKE 'lg:draft:%'").get().n, 0);

    // A row the profile can't serve says why; an invalid draft is refused.
    const trakt = await post({ catalogs: profile.catalogs, type: 'movie', id: 'trakt_most_watched_movies' });
    assert.equal(trakt.statusCode, 422);
    assert.equal(trakt.json().error, 'TRAKT_CLIENT_ID missing');
    assert.equal((await post({ catalogs: [{ id: 'x', type: 'movie', source: { kind: 'nope' } }], type: 'movie', id: 'x' })).statusCode, 400);
  } finally {
    f.restore();
  }
});

test('builtins list resolves every entry once, in the profile language', async () => {
  saveProfile('builtins', { ...profile, language: 'it-IT' }, 'tok_builtins_test_123456');
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const r = await app.inject({ url: '/api/profiles/builtins/builtins', headers: { cookie } });
  assert.equal(r.statusCode, 200);
  const { catalogs, services } = r.json() as { catalogs: { id: string; type: string; name: string; family: string }[]; services: { key: string }[] };
  assert.ok(catalogs.length > 200);
  assert.equal(new Set(catalogs.map((c) => `${c.type}:${c.id}`)).size, catalogs.length);
  assert.equal(catalogs.find((c) => c.id === 'tmdb_now_playing_movies')?.name, 'Al cinema');
  assert.ok(!catalogs.some((c) => c.id === 'tmdb_now_playing_series'));
  assert.ok(services.some((s) => s.key === 'netflix'));

  // One predefined catalog's source, for "Customize".
  const one = await app.inject({ url: '/api/profiles/builtins/builtins/genre_action_movies', headers: { cookie } });
  const b = one.json() as { type: string; source: { kind: string; path: string; params: Record<string, unknown> } };
  assert.equal(b.type, 'movie');
  assert.equal(b.source.kind, 'tmdb');
  assert.equal(b.source.path, '/discover/movie');
  assert.equal(b.source.params.with_genres, '28');
  assert.equal((await app.inject({ url: '/api/profiles/builtins/builtins/nope_movies', headers: { cookie } })).statusCode, 404);
});

test('changing the account needs the current password and ends the other sessions', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const other = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/account', headers: { cookie }, payload });
  assert.equal((await put({ current: 'wrong-password', password: 'new-password' })).statusCode, 401);
  assert.equal((await put({ current: 'test-password', password: 'short' })).statusCode, 400);
  const ok = await put({ current: 'test-password', username: 'admin', password: 'new-password' });
  assert.equal(ok.statusCode, 200);
  const renewed = String(ok.headers['set-cookie']).split(';')[0]!;
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie: renewed } })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie: other } })).statusCode, 401);
  assert.equal((await login(app, 'new-password')).statusCode, 200);
  // Back to the password the other tests use.
  const back = await app.inject({ method: 'PUT', url: '/api/account', headers: { cookie: renewed }, payload: { current: 'new-password', password: 'test-password' } });
  assert.equal(back.statusCode, 200);
});

test('API changes only from the editor itself: cross-site requests and plain-text bodies are refused', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const post = (headers: Record<string, string>, payload: unknown = { value: '' }) =>
    app.inject({ method: 'PUT', url: '/api/keys/trakt', headers: { cookie, ...headers }, payload: payload as object });
  assert.equal((await post({ 'sec-fetch-site': 'same-site' })).statusCode, 403);
  assert.equal((await post({ 'sec-fetch-site': 'cross-site' })).statusCode, 403);
  assert.equal((await post({ origin: 'https://evil.example' })).statusCode, 403);
  assert.equal((await app.inject({ method: 'POST', url: '/api/login', headers: { 'sec-fetch-site': 'cross-site' }, payload: {} })).statusCode, 403);
  const text = await app.inject({ method: 'POST', url: '/api/logout-others', headers: { cookie, 'content-type': 'text/plain' }, payload: 'x' });
  assert.equal(text.statusCode, 415);
  assert.equal((await post({ 'sec-fetch-site': 'same-origin' })).statusCode, 200);
  assert.equal((await post({ origin: 'http://localhost:80' })).statusCode, 200);
  // Reading stays possible from anywhere the cookie goes (it is SameSite=Strict).
  assert.equal((await app.inject({ url: '/api/keys', headers: { cookie, 'sec-fetch-site': 'same-site' } })).statusCode, 200);
});

test('log out the other devices: old cookies stop working, this one is renewed', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const other = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const r = await app.inject({ method: 'POST', url: '/api/logout-others', headers: { cookie } });
  assert.equal(r.statusCode, 200);
  const renewed = String(r.headers['set-cookie']).split(';')[0]!;
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie: renewed } })).statusCode, 200);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie } })).statusCode, 401);
  assert.equal((await app.inject({ url: '/api/profiles', headers: { cookie: other } })).statusCode, 401);
});

test('X-Forwarded-For is believed only from private networks (a reverse proxy), not from the internet', async () => {
  const app = buildServer();
  app.get('/test/ip', async (req) => ({ ip: req.ip, host: req.host }));
  const ip = async (remoteAddress: string) =>
    (await app.inject({ url: '/test/ip', remoteAddress, headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9', 'x-forwarded-host': 'evil.example' } })).json();
  assert.deepEqual(await ip('203.0.113.5'), { ip: '203.0.113.5', host: 'localhost:80' });
  // Behind a proxy on the LAN: the address the proxy saw, not the one the client wrote.
  assert.equal((await ip('172.18.0.2')).ip, '203.0.113.9');
});

test('editor at the root: pages fall back to index.html, /ui redirects, unknown files are 404', async () => {
  const app = buildServer();
  const old = await app.inject('/ui/settings/keys?x=1');
  assert.equal(old.statusCode, 301);
  assert.equal(old.headers.location, '/settings/keys?x=1');
  assert.equal((await app.inject('/ui')).headers.location, '/');
  assert.match((await app.inject('/ui/sw.js')).body, /unregister/);
  assert.equal((await app.inject('/api/nothing')).statusCode, 401);
  // Percent-encoded paths reach the same routes: they need a session too, and get no CORS header.
  for (const url of ['/%61pi/keys', '/api/%6beys', '/%61%70%69/profiles', '/%61pi/status/']) {
    const r = await app.inject(url);
    assert.equal(r.statusCode, 401, url);
    assert.equal(r.headers['access-control-allow-origin'], undefined, url);
  }
  assert.equal((await app.inject('/%61pi/session')).statusCode, 200);
  assert.equal((await app.inject('/nothing/manifest.json')).statusCode, 404);
  const page = await app.inject('/home');
  if (page.statusCode === 503) return; // editor not built in this checkout
  assert.equal(page.statusCode, 200);
  assert.match(page.headers['content-type'] as string, /text\/html/);
  assert.match(page.headers['content-security-policy'] as string, /default-src 'self'/);
  assert.equal((await app.inject('/')).statusCode, 200);
  assert.equal((await app.inject('/settings/keys')).statusCode, 200);
  assert.equal((await app.inject('/assets/missing.js')).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: '/home' })).statusCode, 404);
  assert.equal((await app.inject('/..%2f..%2fpackage.json')).statusCode, 404);
  assert.doesNotMatch((await app.inject('/..%2f..%2fpackage.json')).body, /"dependencies"/);
});

test('API keys: .env seeds them once, checked before saving, deletable, never returned whole', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const put = (name: string, value: string) => app.inject({ method: 'PUT', url: `/api/keys/${name}`, headers: { cookie }, payload: { value } });
  let traktStatus = 200;
  const f = stubFetch((url) => {
    if (url.host === 'api.trakt.tv') return new Response('[]', { status: traktStatus });
    if (url.host === 'api.mdblist.com') throw new Error('offline');
    return {};
  });
  try {
    const before = (await app.inject({ url: '/api/keys', headers: { cookie } })).json();
    assert.deepEqual(before.tmdb, { set: true, hint: getKey('tmdb') && `…${getKey('tmdb').slice(-4)}` });
    assert.equal(before.trakt.set, false);

    traktStatus = 403;
    const bad = await put('trakt', 'wrong-client-id');
    assert.equal(bad.statusCode, 422);
    assert.equal(getKey('trakt'), '');

    traktStatus = 200;
    const ok = await put('trakt', 'good-client-id-1234');
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json(), { set: true, hint: '…1234', check: 'ok' });
    assert.equal(getKey('trakt'), 'good-client-id-1234');
    assert.doesNotMatch((await app.inject({ url: '/api/keys', headers: { cookie } })).body, /good-client-id/);
    // A Trakt row becomes available without a restart.
    saveProfile('keys', profile, 'tok_keys_test_1234567890');
    assert.ok(loadProfile('tok_keys_test_1234567890')!.byKey.has('movie:trakt_most_watched_movies'));

    // Service unreachable: saved, marked as not verified.
    const offline = await put('mdblist', 'some-key');
    assert.equal(offline.json().check, 'unreachable');

    // Deleted: the Trakt row is off again.
    assert.equal((await put('trakt', '')).json().set, false);
    assert.ok(!loadProfile('tok_keys_test_1234567890')!.byKey.has('movie:trakt_most_watched_movies'));
    assert.equal((await put('nope', 'x')).statusCode, 404);

    // A key that came from .env can be deleted too, and an unchanged .env doesn't bring it back.
    const tmdb = getKey('tmdb');
    setKey('tmdb', '');
    seedKeysFromEnv();
    assert.equal(getKey('tmdb'), '');
    setKey('tmdb', tmdb);
  } finally {
    setKey('mdblist', '');
    setKey('trakt', '');
    f.restore();
  }
});

test('profiles created empty or imported from a file; an existing one is replaced only when asked', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload });

  const empty = await post({ name: 'Nuovo Profilo', language: 'it-IT', region: 'IT' });
  assert.equal(empty.statusCode, 200);
  assert.equal(empty.json().slug, 'nuovo-profilo');
  assert.deepEqual(getProfileBySlug('nuovo-profilo')!.profile.catalogs, []);
  assert.equal(getProfileBySlug('nuovo-profilo')!.profile.language, 'it-IT');
  assert.equal((await post({ name: '' })).statusCode, 400);

  const token = getProfileBySlug('nuovo-profilo')!.token;
  const again = await post({ data: { ...profile, name: 'Nuovo profilo' } });
  assert.equal(again.statusCode, 409);
  assert.equal(again.json().error, 'exists');
  const replaced = await post({ data: { ...profile, name: 'Nuovo profilo' }, replace: true });
  assert.equal(replaced.statusCode, 200);
  assert.equal(getProfileBySlug('nuovo-profilo')!.token, token);
  assert.equal(getProfileBySlug('nuovo-profilo')!.profile.catalogs.length, 3);
  assert.equal((await post({ data: { name: 'X', catalogs: 'no' } })).statusCode, 400);

  // The starter profile of the setup wizard, with the chosen name, language and country.
  const example = await post({ example: true, name: 'Casa', language: 'it-IT', region: 'IT' });
  assert.equal(example.statusCode, 200);
  const ex = getProfileBySlug('casa')!.profile;
  assert.equal(ex.language, 'it-IT');
  assert.equal(ex.region, 'IT');
  assert.ok(ex.catalogs.length > 3);
});

test('status: source outcomes, failing rows with their last good page, refresh asks the sources again', async () => {
  const { resetStatus } = await import('../src/status.ts');
  const { cacheDelete } = await import('../src/cache.ts');
  resetStatus();
  cacheDelete('cat:status');
  cacheDelete('lg:status');
  cacheDelete('http:');
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  saveProfile('status', profile, 'tok_status_test_1234567890');
  let down = false;
  let lists = 0;
  const f = stubFetch((url) => {
    if (down) return new Response('{}', { status: 503 });
    if (/\/(movie|tv)\/popular$/.test(url.pathname)) {
      lists++;
      return { page: 1, total_pages: 1, results: [{ id: 1 }, { id: 2 }] };
    }
    const id = Number(url.pathname.split('/').pop());
    return { id, title: `M${id}`, name: `S${id}`, external_ids: { imdb_id: `tt${100 + id}` } };
  });
  try {
    // A client reads the manifest and a row.
    await app.inject({ url: '/tok_status_test_1234567890/manifest.json', headers: { 'user-agent': 'NuvioTV/1.0' } });
    await app.inject({ url: '/tok_status_test_1234567890/catalog/movie/a_movies.json' });
    const rows = (await app.inject({ url: '/api/profiles/status/rows/status', headers: { cookie } })).json();
    const a = rows.find((r: { id: string }) => r.id === 'a_movies');
    assert.equal(a.lastGood.count, 2);
    assert.equal(a.failure, null);

    // Refresh with TMDB down: the row fails (and still has its last good page); the source shows the error.
    down = true;
    const r = (await app.inject({ method: 'POST', url: '/api/profiles/status/rows/movie/a_movies/refresh', headers: { cookie } })).json();
    assert.equal(r.lastGood.count, 2);
    assert.equal(r.metas.length, 2);
    const st = (await app.inject({ url: '/api/status', headers: { cookie } })).json();
    assert.ok(st.sources.tmdb.errors > 0 && st.sources.tmdb.ok > 0);
    assert.equal(st.sources.tmdb.lastMessage, 'HTTP 503');
    const prof = st.profiles.find((p: { slug: string }) => p.slug === 'status');
    assert.equal(prof.seen.manifest.ua, 'NuvioTV/1.0');
    assert.equal(prof.counts.catalog, 1);
    assert.deepEqual(prof.failing.map((c: { id: string }) => c.id), ['a_movies']);
    // Built from TMDB's previous answer: marked as stale, not as broken.
    assert.equal(prof.failing[0].failure.stale, true);

    // Back up: refresh asks the list again (not the cached response) and clears the failure.
    down = false;
    const before = lists;
    const ok = (await app.inject({ method: 'POST', url: '/api/profiles/status/rows/movie/a_movies/refresh', headers: { cookie } })).json();
    assert.equal(lists, before + 1);
    assert.equal(ok.failure, null);
    assert.equal((await app.inject({ method: 'POST', url: '/api/profiles/status/rows/movie/nope/refresh', headers: { cookie } })).statusCode, 404);
  } finally {
    f.restore();
  }
});

test('profiles: deleted from the editor (file kept as a backup), never the last one', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  const created = await app.inject({ method: 'POST', url: '/api/profiles', headers: { cookie }, payload: { name: 'Da togliere', language: 'it-IT', region: 'IT' } });
  const slug = created.json().slug;
  const file = path.join(config.dataDir, 'profiles', `${slug}.json`);
  // The file is written with the token: it is enough to restore the profile and its address.
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).token, getProfileBySlug(slug)!.token);
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/profiles/${slug}`, headers: { cookie } })).statusCode, 200);
  assert.equal(getProfileBySlug(slug), undefined);
  assert.ok(!fs.existsSync(file));
  assert.ok(fs.readdirSync(path.join(config.dataDir, 'profiles', 'deleted')).some((f) => f.startsWith(`${slug}-`)));
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/profiles/${slug}`, headers: { cookie } })).statusCode, 404);
});

test('discover options: genres in the profile language (English list when TMDB fails), services with provider IDs', async () => {
  const app = buildServer();
  const cookie = String((await login(app)).headers['set-cookie']).split(';')[0]!;
  saveProfile('discover', { ...profile, language: 'it-IT' }, 'tok_discover_test_123456789');
  const f = stubFetch((url) => {
    if (url.pathname === '/3/genre/movie/list') return { genres: [{ id: 28, name: 'Azione' }] };
    throw new TypeError('fetch failed');
  });
  try {
    const r = (await app.inject({ url: '/api/profiles/discover/discover-options', headers: { cookie } })).json();
    assert.deepEqual(r.genres.movie, [{ id: 28, name: 'Azione' }]);
    assert.ok(r.genres.series.some((g: { id: number; name: string }) => g.id === 10765 && g.name === 'Sci-Fi & Fantasy'));
    assert.deepEqual(r.services.find((s: { label: string }) => s.label === 'Netflix'), { label: 'Netflix', provider: '8' });
  } finally {
    f.restore();
  }
});
