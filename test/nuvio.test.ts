import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadProfile, saveProfile } from '../src/profile/store.ts';
import { mergeAddons, mergeCollections, mergeHomeOrder, nuvioLink, nuvioPush, nuvioStatus, nuvioUnlink, type HomeItem } from '../src/nuvio.ts';
import type { NuvioCollection, Profile } from '../src/types.ts';

const col = (id: string, addonId: string, pinToTop = false): NuvioCollection => ({
  id, title: id, pinToTop, folders: [{ id: `${id}-f`, title: 'f', catalogSources: [{ addonId, type: 'movie', catalogId: 'x', genre: null }] }],
});
const row = (addon: string, id: string, order: number): HomeItem => ({
  addon_id: addon, type: 'movie', catalog_id: id, enabled: true, order, custom_title: '', is_collection: false, collection_id: '',
});
const colItem = (id: string, order: number): HomeItem => ({
  addon_id: '', type: '', catalog_id: '', enabled: true, order, custom_title: '', is_collection: true, collection_id: id,
});
const label = (it: HomeItem) => (it.is_collection ? `c:${it.collection_id}` : `${it.addon_id}:${it.catalog_id}`);

test('addons: MyShelf added at the end once, found again by its token', () => {
  const other = { url: 'https://other.example/manifest.json', name: 'Other', enabled: true, sort_order: 0 };
  const added = mergeAddons([other], 'https://host/TOKEN/manifest.json', 'TOKEN');
  assert.deepEqual(added?.map((a) => [a.url, a.sort_order]), [['https://other.example/manifest.json', 0], ['https://host/TOKEN/manifest.json', 1]]);
  // Already installed (even from another address): nothing to write.
  assert.equal(mergeAddons([other, { url: 'http://lan:7000/TOKEN/manifest.json', enabled: true, sort_order: 1 }], 'https://host/TOKEN/manifest.json', 'TOKEN'), undefined);
  // Installed but disabled: enabled again, in place.
  const off = mergeAddons([{ url: 'http://lan:7000/TOKEN/manifest.json', enabled: false, sort_order: 0 }, other], 'https://host/TOKEN/manifest.json', 'TOKEN');
  assert.deepEqual(off?.map((a) => [a.url, a.enabled]), [['http://lan:7000/TOKEN/manifest.json', true], ['https://other.example/manifest.json', true]]);
});

test('collections: ours replaced in place, the user\'s kept, removed ones of this addon dropped', () => {
  const existing = [col('mine', 'someone.else'), col('a', 'me'), col('old', 'me'), col('b', 'me')];
  const r = mergeCollections(existing, [col('b', 'me'), col('a', 'me'), col('new', 'me')], 'me');
  assert.deepEqual(r.collections.map((c) => c.id), ['mine', 'b', 'a', 'new']);
  assert.deepEqual(r.removed, ['old']);
  // First time: ours go first.
  assert.deepEqual(mergeCollections([col('mine', 'x')], [col('a', 'me')], 'me').collections.map((c) => c.id), ['a', 'mine']);
});

test('home order: pinned collections on top, our rows where they were, other entries untouched', () => {
  const settings = {
    hide_unreleased_content: true,
    items: [
      row('cinemeta', 'top', 0),
      row('me', 'old_row', 1),
      colItem('user_col', 2),
      row('me', 'b', 3),
      colItem('pinned', 4),
      row('other', 'z', 5),
      colItem('gone', 6),
    ],
  };
  const next = mergeHomeOrder(settings, {
    addonId: 'me',
    rows: [{ type: 'movie', id: 'a' }, { type: 'movie', id: 'b' }],
    collections: [{ id: 'pinned', pinned: true }, { id: 'loose', pinned: false }],
    removed: ['gone'],
  });
  const items = next.items as HomeItem[];
  assert.deepEqual(items.map(label), ['c:pinned', 'cinemeta:top', 'me:a', 'me:b', 'c:loose', 'c:user_col', 'other:z']);
  assert.deepEqual(items.map((i) => i.order), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(next.hide_unreleased_content, true);
  assert.equal(items[2]!.key, 'me:movie:a');
  assert.equal(items[0]!.key, 'collection_pinned');
  // Nothing saved yet in Nuvio: just ours.
  assert.deepEqual((mergeHomeOrder(null, { addonId: 'me', rows: [{ type: 'series', id: 's' }], collections: [], removed: [] }).items as HomeItem[]).map(label), ['me:s']);
});

const profile: Profile = {
  name: 'Nuvio push',
  language: 'en-US',
  region: 'US',
  catalogs: [
    { id: 'pop', type: 'movie', name: 'Popular', source: { kind: 'tmdb', path: '/movie/popular' } },
    { id: 'hidden', type: 'movie', name: 'Hidden', home: false, source: { kind: 'tmdb', path: '/movie/top_rated' } },
  ],
  collections: [
    { id: 'studios', title: 'Studios', pinToTop: true, folders: [{ id: 'f1', title: 'A', coverImageUrl: 'https://img/a.jpg', catalogSources: [{ addonId: '', type: 'movie', catalogId: 'hidden', genre: null }] }] },
  ],
};

test('link, push to a Nuvio profile, unlink', async () => {
  const sp = saveProfile('nuvio-push', profile);
  const lp = loadProfile(sp.token)!;
  const writes: Record<string, unknown> = {};
  let refreshed = 0;
  const f = stubFetch(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    assert.equal((init?.headers as Record<string, string>).apikey?.startsWith('sb_publishable_'), true);
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'password') {
        if (body.password !== 'pw') return new Response('{"error_description":"Invalid login credentials"}', { status: 400 });
        return { access_token: 'acc', refresh_token: 'ref1', expires_in: 0 };
      }
      refreshed++;
      assert.equal(body.refresh_token, 'ref1');
      return { access_token: 'acc2', refresh_token: 'ref2', expires_in: 3600 };
    }
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer acc2');
    if (url.pathname === '/rest/v1/rpc/sync_pull_profiles') return [{ profile_index: 1, name: 'Main' }, { profile_index: 2, name: 'Kid', uses_primary_addons: true }];
    if (url.pathname === '/rest/v1/addons') {
      assert.equal(url.searchParams.get('profile_id'), 'eq.1');
      return [{ url: 'https://other/manifest.json', name: 'Other', enabled: true, sort_order: 0 }];
    }
    if (url.pathname === '/rest/v1/rpc/sync_pull_collections') return [{ profile_id: body.p_profile_id, collections_json: [col('user', 'someone')] }];
    if (url.pathname === '/rest/v1/rpc/sync_pull_home_catalog_settings') {
      assert.equal(body.p_platform, 'home_catalog_shared');
      return [{ settings_json: { items: [row('someone', 'x', 0)] } }];
    }
    if (url.pathname.startsWith('/rest/v1/rpc/sync_push_')) {
      writes[`${url.pathname.slice(23)}:${body.p_profile_id}`] = body;
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  try {
    await assert.rejects(nuvioLink('me@example.com', 'wrong'), { code: 'invalid' });
    assert.equal(nuvioStatus().linked, false);
    await nuvioLink('me@example.com', 'pw');
    assert.deepEqual(nuvioStatus(), { linked: true, email: 'me@example.com', server: '', customKey: false });

    const results = await nuvioPush(lp, [1, 2], 'https://shelf.example');
    assert.equal(refreshed, 1);
    assert.deepEqual(results.map((r) => [r.index, r.ok, r.addon]), [[1, true, 'added'], [2, true, 'shared_missing']]);
    // Addons: written only for the profile that has its own.
    assert.deepEqual((writes['addons:1'] as { p_addons: Array<{ url: string }> }).p_addons.map((a) => a.url), ['https://other/manifest.json', `https://shelf.example/${sp.token}/manifest.json`]);
    assert.equal(writes['addons:2'], undefined);
    const cols = (writes['collections:2'] as { p_collections_json: NuvioCollection[] }).p_collections_json;
    assert.deepEqual(cols.map((c) => c.id), ['studios', 'user']);
    assert.equal(cols[0]!.folders[0]!.catalogSources[0]!.addonId, 'community.myshelf.nuvio-push');
    const home = (writes['home_catalog_settings:1'] as { p_settings_json: { items: HomeItem[] } }).p_settings_json.items;
    // Only home rows (not the hidden catalog nor search) and the pinned collection first.
    assert.deepEqual(home.map(label), ['c:studios', 'community.myshelf.nuvio-push:pop', 'someone:x']);

    await nuvioUnlink();
    assert.equal(nuvioStatus().linked, false);
    await assert.rejects(nuvioPush(lp, [1], 'https://shelf.example'), { code: 'auth' });
  } finally {
    f.restore();
  }
});
