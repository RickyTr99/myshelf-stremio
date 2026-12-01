import './helpers.ts';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { deleteSetting, setSetting } from '../src/db.ts';
import { cimdFetch, isPublicAddress, resolveClient } from '../src/mcp/oauth.ts';
import { saveProfile } from '../src/profile/store.ts';
import { buildServer } from '../src/server.ts';
import { setupCode } from '../src/ui/auth.ts';

type App = ReturnType<typeof buildServer>;

saveProfile('oa', { name: 'OA', language: 'en-US', region: 'US', catalogs: [{ id: 'pop', type: 'movie', name: 'Pop', source: { kind: 'tmdb', path: '/movie/popular' } }] }, 'tok_oauth_test_123456789');

let account: Promise<unknown> | undefined;
async function session(app: App) {
  account ??= app.inject({ method: 'POST', url: '/api/setup', payload: { code: setupCode(), username: 'admin', password: 'test-password' } });
  await account;
  const r = await app.inject({ method: 'POST', url: '/api/login', payload: { username: 'admin', password: 'test-password' } });
  return String(r.headers['set-cookie']).split(';')[0]!;
}

const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const verifier = crypto.randomBytes(32).toString('base64url');
const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

const form = (o: Record<string, string>) => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  payload: new URLSearchParams(o).toString(),
});

async function register(app: App, redirect_uris: string[] = [REDIRECT]) {
  return app.inject({ method: 'POST', url: '/oauth/register', payload: { client_name: 'Claude', redirect_uris, token_endpoint_auth_method: 'none' } });
}

function authorizeUrl(clientId: string, extra: Record<string, string> = {}) {
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', scope: 'myshelf offline_access', resource: 'http://localhost:80/mcp', ...extra });
  return `/oauth/authorize?${q}`;
}

/** Register, authorize, consent: the code. */
async function getCode(app: App, cookie: string, clientId: string) {
  const a = await app.inject({ url: authorizeUrl(clientId) });
  assert.equal(a.statusCode, 302);
  const req = /req=([\w-]+)/.exec(String(a.headers.location))![1]!;
  const d = await app.inject({ method: 'POST', url: '/api/oauth/decision', headers: { cookie }, payload: { req, allow: true } });
  const redirect = new URL(d.json().redirect);
  assert.equal(redirect.origin + redirect.pathname, REDIRECT);
  assert.equal(redirect.searchParams.get('state'), 'st8');
  return redirect.searchParams.get('code')!;
}

test('oauth: everything is 404 while the AI access is off', async () => {
  deleteSetting('mcp.enabled');
  const app = buildServer();
  for (const url of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server', '/oauth/authorize']) {
    assert.equal((await app.inject(url)).statusCode, 404, url);
  }
  assert.equal((await register(app)).statusCode, 404);
  // Unknown discovery paths never get the editor's HTML.
  setSetting('mcp.enabled', '1');
  const oidc = await app.inject('/.well-known/openid-configuration');
  assert.equal(oidc.statusCode, 404);
  assert.match(String(oidc.headers['content-type']), /json/);
});

test('oauth: metadata point to this server, with PKCE S256, DCR and CIMD', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const pr = (await app.inject('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(pr.resource, 'http://localhost:80/mcp');
  assert.deepEqual(pr.authorization_servers, ['http://localhost:80']);
  assert.deepEqual((await app.inject('/.well-known/oauth-protected-resource')).json(), pr);
  const as = (await app.inject('/.well-known/oauth-authorization-server')).json();
  assert.equal(as.issuer, 'http://localhost:80');
  assert.equal(as.token_endpoint, 'http://localhost:80/oauth/token');
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  assert.equal(as.client_id_metadata_document_supported, true);
  assert.ok(as.scopes_supported.includes('offline_access'));
});

test('oauth: registration takes https or loopback redirects, public clients only', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  assert.equal((await register(app, ['http://evil.example/cb'])).statusCode, 400);
  assert.equal((await register(app, [])).statusCode, 400);
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/register', payload: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' } })).statusCode, 400);
  const ok = await register(app, [REDIRECT, 'http://localhost:33418/callback']);
  assert.equal(ok.statusCode, 201);
  assert.match(ok.json().client_id, /^mcl_/);
});

test('oauth: authorize refuses unknown clients and redirects, sends other errors back', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const id = (await register(app)).json().client_id;
  assert.equal((await app.inject({ url: authorizeUrl('mcl_nope') })).statusCode, 400);
  assert.equal((await app.inject({ url: authorizeUrl(id, { redirect_uri: 'https://evil.example/cb' }) })).statusCode, 400);
  const noPkce = await app.inject({ url: authorizeUrl(id, { code_challenge_method: 'plain' }) });
  assert.equal(noPkce.statusCode, 302);
  assert.match(String(noPkce.headers.location), /^https:\/\/claude\.ai\/api\/mcp\/auth_callback\?error=invalid_request/);
  const badResource = await app.inject({ url: authorizeUrl(id, { resource: 'https://other.example/mcp' }) });
  assert.match(String(badResource.headers.location), /error=invalid_target/);
  const ok = await app.inject({ url: authorizeUrl(id) });
  assert.match(String(ok.headers.location), /^\/authorize\?req=/);
});

test('oauth: loopback redirects match on any port', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const id = (await register(app, ['http://localhost:1234/callback'])).json().client_id;
  const r = await app.inject({ url: authorizeUrl(id, { redirect_uri: 'http://localhost:55555/callback' }) });
  assert.match(String(r.headers.location), /^\/authorize\?req=/);
  const other = await app.inject({ url: authorizeUrl(id, { redirect_uri: 'http://localhost:55555/other' }) });
  assert.equal(other.statusCode, 400);
});

test('oauth: consent needs the session and the editor\'s own pages; refusing sends access_denied', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const id = (await register(app)).json().client_id;
  const req = /req=([\w-]+)/.exec(String((await app.inject({ url: authorizeUrl(id) })).headers.location))![1]!;
  assert.equal((await app.inject({ url: `/api/oauth/requests/${req}` })).statusCode, 401);
  const cookie = await session(app);
  const info = (await app.inject({ url: `/api/oauth/requests/${req}`, headers: { cookie } })).json();
  assert.deepEqual(info, { client: 'Claude', redirectHost: 'claude.ai' });
  assert.equal((await app.inject({ method: 'POST', url: '/api/oauth/decision', headers: { cookie, 'sec-fetch-site': 'cross-site' }, payload: { req, allow: true } })).statusCode, 403);
  const no = await app.inject({ method: 'POST', url: '/api/oauth/decision', headers: { cookie }, payload: { req, allow: false } });
  assert.match(no.json().redirect, /error=access_denied&state=st8/);
  // Used up.
  assert.equal((await app.inject({ method: 'POST', url: '/api/oauth/decision', headers: { cookie }, payload: { req, allow: true } })).statusCode, 404);
});

test('oauth: code → tokens → /mcp; codes are single use, verifier checked, refresh rotates, replay revokes', async (t) => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const cookie = await session(app);
  const id = (await register(app)).json().client_id;

  // Wrong verifier: the code is gone anyway.
  const c1 = await getCode(app, cookie, id);
  const bad = await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'authorization_code', code: c1, code_verifier: 'x'.repeat(43), client_id: id, redirect_uri: REDIRECT }) });
  assert.equal(bad.json().error, 'invalid_grant');
  const again = await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'authorization_code', code: c1, code_verifier: verifier, client_id: id, redirect_uri: REDIRECT }) });
  assert.equal(again.json().error, 'invalid_grant');

  const code = await getCode(app, cookie, id);
  const other = await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: 'mcl_other', redirect_uri: REDIRECT }) });
  assert.equal(other.json().error, 'invalid_grant', 'another client');
  const code2 = await getCode(app, cookie, id);
  const tok = await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'authorization_code', code: code2, code_verifier: verifier, client_id: id, redirect_uri: REDIRECT }) });
  assert.equal(tok.statusCode, 200);
  assert.equal(tok.headers['cache-control'], 'no-store');
  const body = tok.json();
  assert.match(body.access_token, /^msa_/);
  assert.match(body.refresh_token, /^msr_/);
  assert.equal(body.token_type, 'Bearer');
  assert.equal(body.scope, 'myshelf offline_access');

  const list = (access: string) => app.inject({
    method: 'POST', url: '/mcp',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${access}` },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  });
  assert.equal((await list(body.access_token)).statusCode, 200);

  // Settings → AI lists the connected client.
  const st = (await app.inject({ url: '/api/mcp', headers: { cookie } })).json();
  assert.equal(st.clients.length, 1);
  assert.equal(st.clients[0].name, 'Claude');
  assert.ok(!JSON.stringify(st).includes(body.refresh_token));

  const r2 = (await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'refresh_token', refresh_token: body.refresh_token, client_id: id }) })).json();
  assert.match(r2.refresh_token, /^msr_/);
  assert.notEqual(r2.refresh_token, body.refresh_token);
  // A replay right away (a client retrying): refused, nothing revoked.
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'refresh_token', refresh_token: body.refresh_token, client_id: id }) })).json().error, 'invalid_grant');
  assert.equal((await list(r2.access_token)).statusCode, 200);
  // A replay later: the whole consent is revoked.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 120_000 });
  try {
    assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'refresh_token', refresh_token: body.refresh_token, client_id: id }) })).json().error, 'invalid_grant');
  } finally {
    t.mock.timers.reset();
  }
  assert.equal((await list(r2.access_token)).statusCode, 401);
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'refresh_token', refresh_token: r2.refresh_token, client_id: id }) })).json().error, 'invalid_grant');
  assert.equal((await app.inject({ url: '/api/mcp', headers: { cookie } })).json().clients.length, 0);
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'password' }) })).json().error, 'invalid_client');
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'password', client_id: id }) })).json().error, 'unsupported_grant_type');
});

test('oauth: revoking a connected client from Settings ends its access', async () => {
  setSetting('mcp.enabled', '1');
  const app = buildServer();
  const cookie = await session(app);
  const id = (await register(app)).json().client_id;
  const code = await getCode(app, cookie, id);
  const tok = (await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: id, redirect_uri: REDIRECT }) })).json();
  const grant = (await app.inject({ url: '/api/mcp', headers: { cookie } })).json().clients[0].id;
  assert.equal((await app.inject({ method: 'DELETE', url: `/api/mcp/grants/${grant}`, headers: { cookie } })).statusCode, 200);
  assert.equal((await app.inject({ method: 'POST', url: '/oauth/token', ...form({ grant_type: 'refresh_token', refresh_token: tok.refresh_token, client_id: id }) })).json().error, 'invalid_grant');
});

test('oauth: CIMD documents (public hosts only, client_id must match)', async () => {
  assert.equal(isPublicAddress('8.8.8.8'), true);
  assert.equal(isPublicAddress('2606:4700::1111'), true);
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1', '100.64.0.1', '0.0.0.0']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  const url = 'https://client.example/oauth/metadata.json';
  const original = cimdFetch.get;
  try {
    cimdFetch.get = async () => ({ client_id: 'https://other.example/x', client_name: 'X', redirect_uris: [REDIRECT] });
    assert.equal(await resolveClient(url), undefined, 'client_id differs');
    cimdFetch.get = async () => ({ client_id: url, client_name: 'Claude', redirect_uris: ['http://evil.example/cb'] });
    assert.equal(await resolveClient(url), undefined, 'redirect not allowed');
    let fetched = 0;
    cimdFetch.get = async () => {
      fetched++;
      return { client_id: url, client_name: 'Claude', redirect_uris: [REDIRECT] };
    };
    const c = await resolveClient(url);
    assert.equal(c?.name, 'Claude');
    assert.equal((await resolveClient(url))?.name, 'Claude');
    assert.equal(fetched, 1, 'kept a day');
    assert.equal(await resolveClient('http://client.example/x'), undefined, 'https only');

    setSetting('mcp.enabled', '1');
    const app = buildServer();
    const r = await app.inject({ url: authorizeUrl(url) });
    assert.match(String(r.headers.location), /^\/authorize\?req=/);
  } finally {
    cimdFetch.get = original;
  }
});
