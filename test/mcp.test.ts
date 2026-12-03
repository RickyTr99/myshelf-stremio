import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteSetting, setSetting } from '../src/db.ts';
import { aiActions, clearAiActions } from '../src/mcp/log.ts';
import { revokeAllTokens, newPersonalToken } from '../src/mcp/tokens.ts';
import { nuvioAddAccount, nuvioTargets } from '../src/nuvio.ts';
import { getProfileBySlug, saveProfile } from '../src/profile/store.ts';
import { listVersions } from '../src/profile/versions.ts';
import { getKey } from '../src/secrets.ts';
import { buildServer } from '../src/server.ts';
import { setupCode } from '../src/ui/auth.ts';
import type { Profile } from '../src/types.ts';

const profile: Profile = {
  name: 'Mcp',
  language: 'en-US',
  region: 'US',
  catalogs: [
    { id: 'pop_movies', type: 'movie', name: 'Popular', source: { kind: 'tmdb', path: '/movie/popular' } },
    { id: 'picks', type: 'movie', name: 'Picks', home: false, source: { kind: 'list', items: ['tmdb:1'] } },
  ],
  collections: [{ id: 'c1', title: 'Col', folders: [{ id: 'f1', title: 'Fold', catalogSources: [{ addonId: '', type: 'movie', catalogId: 'picks', genre: null }] }] }],
};

type App = ReturnType<typeof buildServer>;
const P = '2025-06-18';

function rpc(app: App, token: string | undefined, method: string, params: unknown = {}, extra: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': P,
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...extra,
    },
    payload: { jsonrpc: '2.0', id: 1, method, params },
  });
}

/** The JSON-RPC answer, from a JSON body or the first SSE message. */
function answer(body: string): { result?: Record<string, unknown>; error?: { message: string } } {
  const data = /^data: (.*)$/m.exec(body)?.[1] ?? body;
  return JSON.parse(data);
}

async function call(app: App, token: string, name: string, args: Record<string, unknown> = {}) {
  const r = answer((await rpc(app, token, 'tools/call', { name, arguments: args })).body).result as { content: Array<{ text: string }>; isError?: boolean; structuredContent?: Record<string, unknown> };
  return { error: r.isError === true, text: r.content[0]!.text, data: r.structuredContent };
}

function fakeTmdb() {
  return stubFetch(tmdbHandler);
}

function tmdbHandler(url: URL): unknown {
  {
    const p = url.pathname.replace('/3', '');
    let m: RegExpExecArray | null;
    if (p === '/movie/popular') return { results: [{ id: 1 }, { id: 2 }], total_pages: 1 };
    if (p === '/discover/movie') return { results: [{ id: 3 }], total_pages: 1 };
    if (p === '/search/movie' || p === '/search/tv') {
      return { results: url.searchParams.get('page') === '2' ? [] : [{ id: 603, title: 'The Matrix', original_title: 'The Matrix', release_date: '1999-03-30', vote_count: 20000, popularity: 50 }] };
    }
    if (p === '/search/person') return { results: [] };
    if ((m = /^\/movie\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      return { id, title: `Movie ${id}`, poster_path: `/p${id}.jpg`, release_date: '2001-01-01', external_ids: { imdb_id: `tt${id}` }, images: { logos: [] } };
    }
    return { results: [], genres: [] };
  }
}

test('mcp: 404 while off, 401 with the OAuth hint, 405 on GET, no CORS', async () => {
  saveProfile('mcp', profile, 'tok_mcp_test_1234567890');
  const app = buildServer();
  deleteSetting('mcp.enabled');
  assert.equal((await rpc(app, undefined, 'tools/list')).statusCode, 404);
  setSetting('mcp.enabled', '1');
  const r = await rpc(app, undefined, 'tools/list');
  assert.equal(r.statusCode, 401);
  assert.match(String(r.headers['www-authenticate']), /^Bearer resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp", scope="myshelf offline_access"$/);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  assert.equal((await rpc(app, 'msp_wrong', 'tools/list')).statusCode, 401);
  const { token } = newPersonalToken('test');
  assert.equal((await app.inject({ method: 'GET', url: '/mcp', headers: { authorization: `Bearer ${token}` } })).statusCode, 405);
  // The addon keeps its CORS header.
  assert.equal((await app.inject('/health')).headers['access-control-allow-origin'], '*');
});

test('mcp: without an https BASE_URL only local requests are served', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const { token } = newPersonalToken('remote');
  const remote = await app.inject({ method: 'POST', url: '/mcp', remoteAddress: '203.0.113.5', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, payload: { jsonrpc: '2.0', id: 1, method: 'tools/list' } });
  assert.equal(remote.statusCode, 503);
  assert.equal((await rpc(app, token, 'tools/list')).statusCode, 200);
});

test('mcp: initialize, tools with annotations, read tools', async () => {
  saveProfile('mcp', profile, 'tok_mcp_test_1234567890');
  setSetting('mcp.enabled', '1');
  const f = fakeTmdb();
  try {
    const app = buildServer();
    const { token } = newPersonalToken('tools');
    const init = answer((await rpc(app, token, 'initialize', { protocolVersion: P, capabilities: {}, clientInfo: { name: 't', version: '1' } })).body);
    assert.match(String(init.result!.instructions), /^MyShelf builds the home/);
    const tools = (answer((await rpc(app, token, 'tools/list')).body).result!.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }>);
    const reading = ['discover_options', 'get_profile', 'get_status', 'get_title', 'list_addon_catalogs', 'list_builtins', 'list_nuvio_targets', 'list_profiles', 'list_versions', 'preview_row', 'search_titles'];
    assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name).sort(), reading);
    const destructive = tools.filter((t) => t.annotations?.destructiveHint === true).map((t) => t.name).sort();
    assert.deepEqual(destructive, ['apply_changes', 'remove_collection', 'remove_folder', 'remove_row', 'replace_profile', 'restore_version', 'send_to_nuvio']);
    assert.ok(tools.some((t) => t.name === 'add_row' && t.annotations?.readOnlyHint === false && t.annotations.destructiveHint === false));

    // Several profiles: `profile` is required.
    saveProfile('other', { ...profile, name: 'Other' });
    const missing = await call(app, token, 'get_profile');
    assert.equal(missing.error, true);
    assert.match(missing.text, /profile required/);

    const p = await call(app, token, 'get_profile', { profile: 'mcp' });
    assert.equal(p.error, false);
    const rows = p.data!.rows as Array<{ row: string; home: boolean; usedIn?: string[] }>;
    assert.deepEqual(rows.map((r) => [r.row, r.home]), [['movie:pop_movies', true], ['movie:picks', false]]);
    assert.deepEqual(rows[1]!.usedIn, ['Col › Fold']);
    assert.deepEqual((p.data!.collections as Array<{ folders: Array<{ rows: string[] }> }>)[0]!.folders[0]!.rows, ['movie:picks']);
    assert.equal(((await call(app, token, 'get_profile', { profile: 'mcp', full: true })).data!.profile as Profile).catalogs.length, 2);

    const s = await call(app, token, 'search_titles', { query: 'matrix', type: 'movie', profile: 'mcp' });
    assert.deepEqual((s.data!.results as Array<{ id: string; year: string }>)[0], { id: 'tmdb:603', type: 'movie', title: 'The Matrix', year: '1999', votes: 20000 });

    const saved = await call(app, token, 'preview_row', { profile: 'mcp', row: 'movie:pop_movies' });
    assert.deepEqual((saved.data!.titles as Array<{ id: string }>).map((t) => t.id), ['tt1', 'tt2']);
    const tried = await call(app, token, 'preview_row', { profile: 'mcp', type: 'movie', source: { kind: 'list', items: ['tmdb:2', 'tmdb:1'] } });
    assert.deepEqual((tried.data!.titles as Array<{ id: string }>).map((t) => t.id), ['tt2', 'tt1']);
    const bad = await call(app, token, 'preview_row', { profile: 'mcp', type: 'movie', source: { kind: 'tmdb', path: 'discover' } });
    assert.equal(bad.error, true);
    assert.match(bad.text, /^invalid: .*source\.path/);
    const off = await call(app, token, 'preview_row', { profile: 'mcp', type: 'movie', source: { kind: 'trakt', path: '/movies/trending' } });
    assert.match(off.text, /^unavailable: TRAKT_CLIENT_ID/);

    const builtins = await call(app, token, 'list_builtins', { profile: 'mcp', family: 'genre', type: 'series' });
    assert.ok((builtins.data!.catalogs as Array<{ row: string }>).every((b) => /^series:genre_/.test(b.row)));

    // No answer carries an API key.
    const key = getKey('tmdb')!;
    for (const name of ['list_profiles', 'discover_options', 'list_versions', 'get_status']) {
      assert.ok(!(await call(app, token, name, name === 'list_profiles' || name === 'get_status' ? {} : { profile: 'mcp' })).text.includes(key));
    }
  } finally {
    f.restore();
  }
});

test('mcp edits: add, move, one version for the round, restore; collections and folders', async () => {
  saveProfile('edit', { ...profile, name: 'Edit' }, 'tok_mcp_edit_1234567890', { author: 'editor' });
  setSetting('mcp.enabled', '1');
  const f = fakeTmdb();
  try {
    const app = buildServer();
    const { token } = newPersonalToken('edits');
    const before = getProfileBySlug('edit')!.profile;

    const added = await call(app, token, 'add_row', { profile: 'edit', type: 'movie', name: 'Korean thrillers', source: { kind: 'tmdb', path: '/discover/movie', params: { with_genres: '53', with_original_language: 'ko' } } });
    assert.equal(added.error, false, added.text);
    assert.deepEqual(added.data!.created, [{ row: 'movie:korean_thrillers_movies' }]);
    assert.equal(added.data!.changed, true);
    const v = added.data!.version as number;
    const moved = await call(app, token, 'move_row', { profile: 'edit', row: 'movie:korean_thrillers_movies', after: 'top' });
    assert.equal(moved.data!.version, v, 'AI edits close together share one version');
    assert.equal(moved.data!.undoes, 2);
    // Home order changes; the hidden row keeps its slot among the rows.
    assert.deepEqual(getProfileBySlug('edit')!.profile.catalogs.filter((c) => c.home !== false).map((c) => c.id), ['korean_thrillers_movies', 'pop_movies']);
    assert.equal(listVersions('edit').length, 1);
    assert.deepEqual(listVersions('edit')[0]!.notes, ['added row Korean thrillers (movie)', 'moved row Korean thrillers (movie)']);

    // A series path in a movie row, an unknown row, a duplicate: nothing saved.
    assert.match((await call(app, token, 'add_row', { profile: 'edit', type: 'movie', name: 'X', source: { kind: 'tmdb', path: '/discover/tv' } })).text, /^invalid: source\.path/);
    assert.match((await call(app, token, 'move_row', { profile: 'edit', row: 'movie:nope', after: 'top' })).text, /^not_found/);
    assert.match((await call(app, token, 'add_row', { profile: 'edit', type: 'movie', source: { kind: 'builtin', id: 'genre_nope_movies' } })).text, /^invalid: source\.id/);

    // Predefined catalog: keeps its ID; a missing key is reported as a problem of the new row.
    const trakt = await call(app, token, 'add_row', { profile: 'edit', type: 'movie', name: 'Trending', source: { kind: 'trakt', path: '/movies/trending' }, home: false });
    assert.deepEqual(trakt.data!.problems, [{ row: 'movie:trending_movies', reason: 'TRAKT_CLIENT_ID missing' }]);

    // Collection with a folder, placed after the first row; a folder added on top; removing a row takes it out of folders.
    const col = await call(app, token, 'add_collection', { profile: 'edit', title: 'Moods', after: 'movie:korean_thrillers_movies', folders: [{ title: 'Dark', rows: ['movie:korean_thrillers_movies', 'movie:picks'] }] });
    assert.equal(col.error, false, col.text);
    const colId = (col.data!.created as Array<{ collection: string }>)[0]!.collection;
    let saved = getProfileBySlug('edit')!.profile;
    assert.equal(saved.collections!.find((c) => c.id === colId)!.homePosition, 1);
    assert.equal((await call(app, token, 'add_folder', { profile: 'edit', collection: colId, title: 'Genre', rows: ['movie:genre_horror_movies'], after: 'top' })).error, false);
    const removed = await call(app, token, 'remove_row', { profile: 'edit', row: 'movie:korean_thrillers_movies' });
    assert.match((removed.data!.changes as string[])[0]!, /also from folder Moods › Dark/);
    saved = getProfileBySlug('edit')!.profile;
    const moods = saved.collections!.find((c) => c.id === colId)!;
    assert.deepEqual(moods.folders.map((x) => [x.title, x.catalogSources.map((s) => s.catalogId)]), [['Genre', ['genre_horror_movies']], ['Dark', ['picks']]]);
    assert.equal(moods.homePosition, 0, 'the collection stays right after the rows above it');

    // apply_changes: one invalid change saves nothing.
    const at = getProfileBySlug('edit')!.updatedAt;
    const bad = await call(app, token, 'apply_changes', { profile: 'edit', changes: [{ op: 'update_settings', name: 'Renamed' }, { op: 'move_row', row: 'movie:nope', after: 'top' }] });
    assert.match(bad.text, /^not_found: changes\[1\] \(move_row\)/);
    assert.equal(getProfileBySlug('edit')!.updatedAt, at);
    assert.match((await call(app, token, 'apply_changes', { profile: 'edit', changes: [{ op: 'fly' }] })).text, /^invalid: changes\[0\]\.op/);
    const both = await call(app, token, 'apply_changes', { profile: 'edit', changes: [{ op: 'update_settings', name: 'Renamed' }, { op: 'update_row', row: 'movie:pop_movies', name: 'Hot', shuffle: 'daily' }] });
    assert.equal(both.error, false, both.text);
    assert.equal(getProfileBySlug('edit')!.profile.name, 'Renamed');

    // Undo the whole round: the profile is back as the editor saved it, and the restore is a version too.
    const back = await call(app, token, 'restore_version', { profile: 'edit', version: v });
    assert.equal(back.error, false, back.text);
    assert.deepEqual(getProfileBySlug('edit')!.profile, before);
    assert.equal(listVersions('edit')[0]!.id, back.data!.version);

    // New profile, copy of another; existing names are refused (no overwrite).
    const made = await call(app, token, 'create_profile', { name: 'Kids', copy_from: 'edit' });
    assert.equal(made.data!.profile, 'kids');
    assert.match(String(made.data!.install_url), /\/manifest\.json$/);
    assert.equal(getProfileBySlug('kids')!.profile.catalogs.length, before.catalogs.length);
    assert.match((await call(app, token, 'create_profile', { name: 'Kids' })).text, /^conflict/);
  } finally {
    f.restore();
  }
});

test('mcp: 20 wrong tokens from one address lock it out', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const from = { remoteAddress: '198.51.100.7' };
  for (let i = 0; i < 20; i++) {
    await app.inject({ method: 'POST', url: '/mcp', ...from, headers: { authorization: 'Bearer msp_nope' }, payload: {} });
  }
  const { token } = newPersonalToken('locked');
  assert.equal((await app.inject({ method: 'POST', url: '/mcp', ...from, headers: { authorization: `Bearer ${token}` }, payload: {} })).statusCode, 429);
});

// The account is created once (as the setup wizard does), as in ui.test.ts.
let account: Promise<unknown> | undefined;
async function session(app: App) {
  account ??= app.inject({ method: 'POST', url: '/api/setup', payload: { code: setupCode(), username: 'admin', password: 'test-password' } });
  await account;
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'admin', password: 'test-password' } });
  return String(r.headers['set-cookie']).split(';')[0]!;
}

test('editor: /updated tells when and by whom the profile was saved, and the version that undoes it', async () => {
  saveProfile('upd', { ...profile, name: 'Upd' }, 'tok_mcp_upd_12345678901', { author: 'editor' });
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const h = { cookie: await session(app) };
  const { token } = newPersonalToken('upd');
  const first = (await app.inject({ url: '/api/profiles/upd/updated', headers: h })).json();
  assert.equal(first.author, 'editor');
  const a = await call(app, token, 'update_settings', { profile: 'upd', name: 'Upd 2' });
  await call(app, token, 'update_row', { profile: 'upd', row: 'movie:pop_movies', name: 'Hot' });
  const u = (await app.inject({ url: '/api/profiles/upd/updated', headers: h })).json();
  assert.equal(u.author, 'ai');
  assert.ok(u.updatedAt > first.updatedAt);
  assert.equal(u.undo, a.data!.version, 'grouped AI saves: the version before the first one');
  const back = await app.inject({ method: 'POST', url: `/api/profiles/upd/versions/${u.undo}/restore`, headers: h, payload: { updatedAt: u.updatedAt } });
  assert.equal(back.statusCode, 200);
  assert.equal(getProfileBySlug('upd')!.profile.name, 'Upd');
});

test('mcp settings: switch, personal tokens shown once, revoke; logging others out revokes every token', async () => {
  revokeAllTokens();
  const app = buildServer();
  assert.equal((await app.inject('/api/mcp')).statusCode, 401);
  const cookie = await session(app);
  const h = { cookie };
  assert.equal((await app.inject({ method: 'PUT', url: '/api/mcp/settings', headers: h, payload: { enabled: false } })).json().enabled, false);
  assert.equal((await app.inject({ method: 'PUT', url: '/api/mcp/settings', headers: h, payload: { enabled: true } })).json().enabled, true);
  // Changes only from the editor's own pages.
  assert.equal((await app.inject({ method: 'PUT', url: '/api/mcp/settings', headers: { ...h, 'sec-fetch-site': 'cross-site' }, payload: { enabled: false } })).statusCode, 403);

  const made = (await app.inject({ method: 'POST', url: '/api/mcp/tokens', headers: h, payload: { name: 'Claude Code' } })).json();
  assert.match(made.token, /^msp_[\w-]{43}$/);
  const st = (await app.inject({ url: '/api/mcp', headers: h })).json();
  assert.equal(st.enabled, true);
  assert.deepEqual(st.tokens.map((t: { name: string }) => t.name), ['Claude Code']);
  assert.ok(!JSON.stringify(st).includes(made.token));
  assert.equal((await rpc(app, made.token, 'tools/list')).statusCode, 200);

  assert.equal((await app.inject({ method: 'DELETE', url: `/api/mcp/grants/${made.id}`, headers: h })).statusCode, 200);
  assert.equal((await rpc(app, made.token, 'tools/list')).statusCode, 401);

  const again = (await app.inject({ method: 'POST', url: '/api/mcp/tokens', headers: h, payload: { name: 'Again' } })).json();
  await app.inject({ method: 'POST', url: '/api/logout-others', headers: h });
  assert.equal((await rpc(app, again.token, 'tools/list')).statusCode, 401);
});

test('activity: the Home sees which AI client works on the profile, the AI is told about unsaved editor changes', async () => {
  saveProfile('act', { ...profile, name: 'Act' }, 'tok_mcp_act_12345678901', { author: 'editor' });
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const h = { cookie: await session(app) };
  const { token } = newPersonalToken('Claude Code');
  assert.deepEqual((await app.inject({ url: '/api/profiles/act/updated', headers: h })).json().ai, []);

  await call(app, token, 'get_profile', { profile: 'act' });
  let ai = (await app.inject({ url: '/api/profiles/act/updated?dirty=0', headers: h })).json().ai;
  assert.equal(ai.length, 1);
  assert.equal(ai[0].client, 'Claude Code');
  assert.equal(ai[0].savedAt, undefined, 'read only so far');

  // The editor has unsaved changes: reads and edits say so.
  await app.inject({ url: '/api/profiles/act/updated?dirty=1', headers: h });
  assert.equal((await call(app, token, 'get_profile', { profile: 'act' })).data!.editorHasUnsavedChanges, true);
  const edit = await call(app, token, 'update_settings', { profile: 'act', name: 'Act 2' });
  assert.match(String(edit.data!.warning), /unsaved changes/);
  ai = (await app.inject({ url: '/api/profiles/act/updated?dirty=0', headers: h })).json().ai;
  assert.ok(ai[0].savedAt, 'it saved');
  // Changes gone (saved or dropped): no warning.
  const next = await call(app, token, 'update_settings', { profile: 'act', name: 'Act 3' });
  assert.equal(next.data!.warning, undefined);
  assert.equal((await call(app, token, 'get_profile', { profile: 'act' })).data!.editorHasUnsavedChanges, undefined);
  // Another profile is not affected.
  saveProfile('act2', { ...profile, name: 'Act two' }, 'tok_mcp_act2_1234567890', { author: 'editor' });
  assert.deepEqual((await app.inject({ url: '/api/profiles/act2/updated', headers: h })).json().ai, []);
});

test('mcp actions: refresh a row, server status, Nuvio targets and send (busy while one runs), the AI log', async () => {
  saveProfile('act4', { ...profile, name: 'Act four' }, 'tok_mcp_act4_1234567890', { author: 'editor' });
  setSetting('mcp.enabled', '1');
  clearAiActions();
  let hold: Promise<void> | undefined;
  const pushes: string[] = [];
  const nuvio = stubFetch(async (url, init) => {
    if (url.host !== 'api.nuvio.tv') return tmdbHandler(url);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname === '/auth/v1/token') return { access_token: 'a', refresh_token: 'r', expires_in: 3600 };
    if (url.pathname === '/rest/v1/rpc/get_avatar_catalog') return [];
    if (url.pathname === '/rest/v1/rpc/sync_pull_profiles') {
      await hold;
      return [{ profile_index: 1, name: 'Main' }, { profile_index: 2, name: 'Kid' }];
    }
    if (url.pathname === '/rest/v1/addons') return [];
    if (url.pathname === '/rest/v1/rpc/sync_pull_collections') return [];
    if (url.pathname === '/rest/v1/rpc/sync_pull_home_catalog_settings') return [];
    if (url.pathname.startsWith('/rest/v1/rpc/sync_push_')) {
      pushes.push(`${url.pathname.slice(23)}:${body.p_profile_id}`);
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  try {
    const app = buildServer();
    const { token } = newPersonalToken('Claude');
    const r = await call(app, token, 'refresh_row', { profile: 'act4', row: 'movie:pop_movies' });
    assert.deepEqual((r.data!.titles as Array<{ id: string }>).map((t) => t.id), ['tt1', 'tt2']);
    assert.equal(r.data!.failure, undefined);
    assert.match((await call(app, token, 'refresh_row', { profile: 'act4', row: 'movie:nope' })).text, /^not_found/);

    const st = await call(app, token, 'get_status');
    assert.equal((st.data!.keys as { tmdb: boolean }).tmdb, true);
    assert.ok((st.data!.profiles as Array<{ slug: string }>).some((p) => p.slug === 'act4'));

    // No account yet: nothing to send to.
    assert.match((await call(app, token, 'send_to_nuvio', { profile: 'act4' })).text, /^invalid: no targets/);
    const acc = await nuvioAddAccount('someone@example.com', 'pw');
    const list = await call(app, token, 'list_nuvio_targets', { profile: 'act4' });
    const accounts = list.data!.accounts as Array<{ account: string; email: string; profiles: Array<{ profile: number; name: string }> }>;
    assert.equal(accounts[0]!.email, 'so…@example.com');
    assert.deepEqual(accounts[0]!.profiles, [{ profile: 1, name: 'Main' }, { profile: 2, name: 'Kid' }]);
    assert.ok(!list.text.includes('someone@'));

    // A send in course: a second one is refused.
    let release!: () => void;
    hold = new Promise((res) => (release = res));
    const first = call(app, token, 'send_to_nuvio', { profile: 'act4', targets: [{ account: acc.id, profile: 2 }] });
    await new Promise((res) => setTimeout(res, 20));
    assert.match((await call(app, token, 'send_to_nuvio', { profile: 'act4', targets: [{ account: acc.id, profile: 2 }] })).text, /^busy/);
    release();
    const sent = await first;
    assert.equal(sent.data!.ok, true);
    assert.deepEqual((sent.data!.results as Array<{ profile: number; ok: boolean }>).map((x) => [x.profile, x.ok]), [[2, true]]);
    assert.ok(pushes.includes('addons:2'));
    // Without targets: the last ones.
    assert.deepEqual(nuvioTargets('act4').targets, [{ account: acc.id, profile: 2 }]);
    assert.equal((await call(app, token, 'send_to_nuvio', { profile: 'act4' })).data!.ok, true);

    // The log: actions and failures, not reads, newest first.
    assert.deepEqual(aiActions().map((a) => [a.tool, a.ok]).reverse(), [
      ['refresh_row', true], ['refresh_row', false], ['send_to_nuvio', false], ['send_to_nuvio', false], ['send_to_nuvio', true], ['send_to_nuvio', true],
    ]);
    assert.equal(aiActions()[0]!.client, 'Claude');
    assert.equal(aiActions()[0]!.profile, 'act4');
    // In the status page only with AI access on.
    const h = { cookie: await session(app) };
    assert.equal((await app.inject({ url: '/api/status', headers: h })).json().ai.length, 6);
    deleteSetting('mcp.enabled');
    assert.equal((await app.inject({ url: '/api/status', headers: h })).json().ai, undefined);
  } finally {
    nuvio.restore();
    deleteSetting('nuvio.accounts');
  }
});
