import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deleteSetting, setSetting } from '../src/db.ts';
import { revokeAllTokens, newPersonalToken } from '../src/mcp/tokens.ts';
import { saveProfile } from '../src/profile/store.ts';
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
  return stubFetch((url) => {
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
  });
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
    assert.match(String(init.result!.instructions), /^MyShelf builds the home screen/);
    const tools = (answer((await rpc(app, token, 'tools/list')).body).result!.tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>);
    assert.deepEqual(tools.map((t) => t.name).sort(), ['discover_options', 'get_profile', 'get_title', 'list_addon_catalogs', 'list_builtins', 'list_profiles', 'list_versions', 'preview_row', 'search_titles']);
    assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true));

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
    for (const name of ['list_profiles', 'discover_options', 'list_versions']) {
      assert.ok(!(await call(app, token, name, name === 'list_profiles' ? {} : { profile: 'mcp' })).text.includes(key));
    }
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
