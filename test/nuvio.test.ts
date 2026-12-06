import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadProfile, saveProfile } from '../src/profile/store.ts';
import { deleteSetting, getSetting, setSetting } from '../src/db.ts';
import { homeSequence, mergeAddons, mergeTvSettings, tvAppSettings, withSharedAppSettings, mergeCollections, mergeHomeOrder, nuvioAccounts, nuvioAddAccount, nuvioProfiles, nuvioPush, nuvioRemoveAccount, nuvioRestoreSharing, nuvioTargets, nuvioUnshare, type HomeItem } from '../src/nuvio.ts';
import type { NuvioCollection, Profile } from '../src/types.ts';
import { viewerFor } from '../src/foryou/viewers.ts';
import { validateProfile } from '../src/profile/validate.ts';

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
    items: [{ row: { type: 'movie', id: 'a' } }, { collection: 'loose', pinned: false }, { row: { type: 'movie', id: 'b' } }, { collection: 'pinned', pinned: true }],
    removed: ['gone'],
  });
  const items = next.items as HomeItem[];
  assert.deepEqual(items.map(label), ['c:pinned', 'cinemeta:top', 'me:a', 'c:loose', 'me:b', 'c:user_col', 'other:z']);
  assert.deepEqual(items.map((i) => i.order), [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(next.hide_unreleased_content, true);
  assert.equal(items[2]!.key, 'me:movie:a');
  assert.equal(items[0]!.key, 'collection_pinned');
  // Nothing saved yet in Nuvio: just ours.
  assert.deepEqual((mergeHomeOrder(null, { addonId: 'me', items: [{ row: { type: 'series', id: 's' } }], removed: [] }).items as HomeItem[]).map(label), ['me:s']);
});

test('home sequence: collections after their number of home rows, at the end without one', () => {
  const catalogs = [
    { type: 'movie', id: 'a' },
    { type: 'movie', id: 'off', home: false },
    { type: 'movie', id: 'b' },
    { type: 'movie', id: 'search' },
  ];
  const rows = [{ type: 'movie', id: 'a' }, { type: 'movie', id: 'b' }];
  const seq = homeSequence(catalogs, [{ ...col('end', 'me'), homePosition: undefined }, { ...col('top', 'me', true), homePosition: 0 }, { ...col('mid', 'me'), homePosition: 1 }, { ...col('far', 'me'), homePosition: 99 }], rows);
  const names = seq.map((it) => ('row' in it ? it.row.id : `c:${it.collection}`));
  // Rows not served in the home (search) are left out; positions count every home row of the profile.
  assert.deepEqual(names, ['c:top', 'a', 'c:mid', 'b', 'c:end', 'c:far']);
  assert.deepEqual(seq[0], { collection: 'top', pinned: true });
});

const profile: Profile = {
  name: 'Nuvio push',
  language: 'en-US',
  region: 'US',
  catalogs: [
    { id: 'foryou_movies', type: 'movie', name: '', source: { kind: 'builtin' } },
    { id: 'pop', type: 'movie', name: 'Popular', source: { kind: 'tmdb', path: '/movie/popular' } },
    { id: 'hidden', type: 'movie', name: 'Hidden', home: false, source: { kind: 'tmdb', path: '/movie/top_rated' } },
  ],
  collections: [
    { id: 'studios', title: 'Studios', pinToTop: true, folders: [{ id: 'f1', title: 'A', coverImageUrl: 'https://img/a.jpg', catalogSources: [{ addonId: '', type: 'movie', catalogId: 'hidden', genre: null }] }] },
  ],
};

test('the first version\'s single account becomes the first of the list, with its chosen profiles', () => {
  setSetting('nuvio.session', JSON.stringify({ email: 'old@example.com', access: 'a', refresh: 'r', expires: 0 }));
  setSetting('nuvio.targets.legacy', JSON.stringify([2, 3]));
  const [acc] = nuvioAccounts();
  assert.equal(acc?.email, 'old@example.com');
  assert.equal(getSetting('nuvio.session'), undefined);
  assert.deepEqual(nuvioTargets('legacy').targets, [{ account: acc!.id, profile: 2 }, { account: acc!.id, profile: 3 }]);
  deleteSetting('nuvio.accounts');
  deleteSetting('nuvio.targets.legacy');
});

test('two accounts: push to both, an expired session fails only its own profiles', async () => {
  const sp = saveProfile('nuvio-push', profile);
  const lp = loadProfile(sp.token)!;
  const writes: Record<string, unknown> = {};
  // Account A: password "pw", access tokens a1/a2; account B: "pw2", its token is refused later.
  let bRefused = false;
  let limited = 0;
  const f = stubFetch(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = (init?.headers as Record<string, string>).Authorization ?? '';
    assert.equal((init?.headers as Record<string, string>).apikey?.startsWith('sb_publishable_'), true);
    if (url.pathname === '/auth/v1/token') {
      if (url.searchParams.get('grant_type') === 'password') {
        if (body.email.toLowerCase() === 'a@example.com' && body.password === 'pw') return { access_token: 'a1', refresh_token: 'ra1', expires_in: 0 };
        if (body.email === 'b@example.com' && body.password === 'pw2') return { access_token: 'b1', refresh_token: 'rb1', expires_in: 0 };
        return new Response('{"error_description":"Invalid login credentials"}', { status: 400 });
      }
      if (body.refresh_token === 'ra1') return { access_token: 'a2', refresh_token: 'ra2', expires_in: 3600 };
      if (body.refresh_token === 'rb1') return { access_token: 'b2', refresh_token: 'rb2', expires_in: 3600 };
      return new Response('{"error_description":"Invalid Refresh Token"}', { status: 400 });
    }
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 });
    if (url.pathname === '/rest/v1/rpc/get_avatar_catalog') return [{ id: 'cat', storage_path: 'animals/cat.png', bg_color: '#123456' }];
    const who = auth.startsWith('Bearer a') ? 'A' : 'B';
    if (bRefused && who === 'B') return new Response('{"message":"JWT expired"}', { status: 401 });
    if (url.pathname === '/rest/v1/rpc/sync_pull_profiles') {
      return who === 'A'
        ? [{ profile_index: 1, name: 'Main', avatar_id: 'cat' }, { profile_index: 2, name: 'Kid', uses_primary_addons: true }]
        : [{ profile_index: 1, name: 'Other house' }];
    }
    if (url.pathname === '/rest/v1/addons') {
      assert.equal(url.searchParams.get('profile_id'), 'eq.1');
      return [{ url: 'https://other/manifest.json', name: 'Other', enabled: true, sort_order: 0 }];
    }
    // Rate limit: the first pull of collections is refused once, then retried.
    if (url.pathname === '/rest/v1/rpc/sync_pull_collections' && limited++ === 0) return new Response('{"message":"Too many requests"}', { status: 429, headers: { 'retry-after': '0' } });
    if (url.pathname === '/rest/v1/rpc/sync_pull_collections') return [{ profile_id: body.p_profile_id, collections_json: [col('user', 'someone')] }];
    if (url.pathname === '/rest/v1/rpc/sync_pull_home_catalog_settings') {
      assert.equal(body.p_platform, 'home_catalog_shared');
      return [{ settings_json: { items: [row('someone', 'x', 0)] } }];
    }
    if (url.pathname.startsWith('/rest/v1/rpc/sync_push_')) {
      writes[`${who}:${url.pathname.slice(23)}:${body.p_profile_id}`] = body;
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  try {
    await assert.rejects(nuvioAddAccount('a@example.com', 'wrong'), { code: 'invalid' });
    assert.equal(nuvioAccounts().length, 0);
    const a = await nuvioAddAccount('a@example.com', 'pw');
    const b = await nuvioAddAccount('b@example.com', 'pw2');
    // The same email again logs in again, it is not a second account.
    assert.equal((await nuvioAddAccount('A@example.com', 'pw')).id, a.id);
    assert.deepEqual(nuvioAccounts().map((x) => x.email), ['A@example.com', 'b@example.com']);

    const profiles = await nuvioProfiles(a.id);
    assert.equal(profiles[0]!.avatar, 'https://api.nuvio.tv/storage/v1/object/public/avatars/animals/cat.png');
    assert.equal(profiles[0]!.color, '#123456');

    const steps: Array<{ done: number; total: number }> = [];
    const results = await nuvioPush(lp, [{ account: a.id, profile: 1 }, { account: a.id, profile: 2 }, { account: b.id, profile: 1 }], 'https://shelf.example', (pr) => steps.push(pr));
    // Progress: 2 profile lists + 8 calls per Nuvio profile, never going back, ending at the total.
    assert.equal(steps[0]!.total, 2 + 3 * 8);
    assert.equal(steps.every((x, i) => i === 0 || x.done >= steps[i - 1]!.done), true);
    assert.equal(steps.at(-1)!.done, steps.at(-1)!.total);
    assert.deepEqual(results.map((r) => [r.account === a.id ? 'A' : 'B', r.profile, r.ok, r.addon]), [['A', 1, true, 'added'], ['A', 2, true, 'shared_missing'], ['B', 1, true, 'added']]);
    assert.equal(limited > 1, true);
    // Addons: written only for the profile that has its own.
    // With the URL of that Nuvio profile's viewer ("For you" rows).
    assert.deepEqual((writes['A:addons:1'] as { p_addons: Array<{ url: string }> }).p_addons.map((x) => x.url), ['https://other/manifest.json', `https://shelf.example/${sp.token}/v/${viewerFor(a.id, 1)}/manifest.json`]);
    assert.deepEqual(results.map((r) => r.personal), [true, false, true]);
    assert.equal(writes['A:addons:2'], undefined);
    const cols = (writes['A:collections:2'] as { p_collections_json: NuvioCollection[] }).p_collections_json;
    assert.deepEqual(cols.map((c) => c.id), ['studios', 'user']);
    assert.equal(cols[0]!.folders[0]!.catalogSources[0]!.addonId, 'community.myshelf.nuvio-push');
    const home = (writes['B:home_catalog_settings:1'] as { p_settings_json: { items: HomeItem[] } }).p_settings_json.items;
    // Only home rows (not the hidden catalog nor search) and the pinned collection first.
    assert.deepEqual(home.map(label), ['c:studios', 'community.myshelf.nuvio-push:foryou_movies', 'community.myshelf.nuvio-push:pop', 'someone:x']);
    // A profile reading profile 1's addons gets no "For you" row in its home.
    const shared = (writes['A:home_catalog_settings:2'] as { p_settings_json: { items: HomeItem[] } }).p_settings_json.items;
    assert.deepEqual(shared.map(label), ['c:studios', 'community.myshelf.nuvio-push:pop', 'someone:x']);
    assert.equal(nuvioTargets('nuvio-push').targets.length, 3);
    assert.equal(nuvioTargets('nuvio-push').pushed?.results.length, 3);

    // B's session is refused: its profile fails with "auth", A still works; B can log in again.
    bRefused = true;
    const again = await nuvioPush(lp, [{ account: a.id, profile: 1 }, { account: b.id, profile: 1 }], 'https://shelf.example');
    assert.deepEqual(again.map((r) => [r.ok, r.error]), [[true, undefined], [false, 'auth']]);
    assert.equal(nuvioAccounts().find((x) => x.id === b.id)?.expired, true);

    assert.equal(await nuvioRemoveAccount(b.id), true);
    assert.deepEqual(nuvioAccounts().map((x) => x.id), [a.id]);
    // Targets of a removed account are forgotten.
    assert.deepEqual(nuvioTargets('nuvio-push').targets, [{ account: a.id, profile: 1 }]);
  } finally {
    f.restore();
  }
});

test('separate addons: backup, copy of profile 1\'s list, sharing off only where the copy is verified; restore', async () => {
  const profiles = [
    { profile_index: 1, name: 'Main', avatar_color_hex: '#111111', uses_primary_addons: false, uses_primary_plugins: false, avatar_id: 'a1', avatar_url: null, pin_enabled: true },
    { profile_index: 2, name: 'Kid', avatar_color_hex: '#222222', uses_primary_addons: true, uses_primary_plugins: true, avatar_id: 'a2', avatar_url: null },
    { profile_index: 3, name: 'Guest', avatar_color_hex: '#333333', uses_primary_addons: true, uses_primary_plugins: false, avatar_id: null, avatar_url: 'https://img/x.png' },
  ];
  const addons: Record<number, Array<{ url: string; name?: string; enabled?: boolean; sort_order: number }>> = {
    1: [{ url: 'https://shelf/T/v/X/manifest.json', name: 'MyShelf', enabled: true, sort_order: 0 }, { url: 'https://streams/manifest.json', enabled: true, sort_order: 1 }],
    2: [{ url: 'https://old/manifest.json', enabled: true, sort_order: 0 }],
    3: [],
  };
  const pushedProfiles: unknown[] = [];
  let failCopyOf3 = true;
  const f = stubFetch(async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (url.pathname === '/auth/v1/token') return { access_token: 'u1', refresh_token: 'r1', expires_in: 3600 };
    if (url.pathname === '/rest/v1/rpc/sync_pull_profiles') return profiles;
    if (url.pathname === '/rest/v1/addons') return addons[Number(url.searchParams.get('profile_id')!.slice(3))] ?? [];
    if (url.pathname === '/rest/v1/rpc/sync_push_addons') {
      // Profile 3's copy is lost the first time (verification must catch it).
      if (!(body.p_profile_id === 3 && failCopyOf3)) addons[body.p_profile_id] = body.p_addons;
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/rest/v1/rpc/sync_push_profiles') {
      pushedProfiles.push(body);
      for (const p of body.p_profiles) Object.assign(profiles.find((x) => x.profile_index === p.profile_index)!, { uses_primary_addons: p.uses_primary_addons });
      return new Response(null, { status: 204 });
    }
    throw new Error(`unexpected ${url.pathname}`);
  });
  try {
    const acc = await nuvioAddAccount('sep@example.com', 'pw');
    const r = await nuvioUnshare(acc.id, [1, 2, 3]);
    assert.deepEqual(r.map((x) => [x.profile, x.ok]), [[1, true], [2, true], [3, false]]);
    assert.deepEqual(addons[2]!.map((a) => a.url), addons[1]!.map((a) => a.url));
    assert.deepEqual(profiles.map((p) => p.uses_primary_addons), [false, false, true]);
    // The whole list is sent, with every profile's fields; avatar_id left out when there is an avatar URL.
    const sent = pushedProfiles[0] as { p_client_max_profiles: number; p_profiles: Array<Record<string, unknown>> };
    assert.equal(sent.p_client_max_profiles, 6);
    assert.deepEqual(sent.p_profiles.map((p) => [p.profile_index, p.name, p.uses_primary_plugins, p.avatar_id, p.avatar_url]), [[1, 'Main', false, 'a1', null], [2, 'Kid', true, 'a2', null], [3, 'Guest', false, null, 'https://img/x.png']]);
    assert.equal(nuvioAccounts().find((a) => a.id === acc.id)?.sharingBackup, true);

    // Again: profile 3 now copied; the first backup (both shared) is kept.
    failCopyOf3 = false;
    assert.deepEqual((await nuvioUnshare(acc.id, [3])).map((x) => x.ok), [true]);
    assert.deepEqual(profiles.map((p) => p.uses_primary_addons), [false, false, false]);

    assert.equal(await nuvioRestoreSharing(acc.id), true);
    assert.deepEqual(profiles.map((p) => p.uses_primary_addons), [false, true, true]);
    assert.deepEqual(addons[2]!.map((a) => a.url), ['https://old/manifest.json']);
    assert.equal(nuvioAccounts().find((a) => a.id === acc.id)?.sharingBackup, false);
    await nuvioRemoveAccount(acc.id);
  } finally {
    f.restore();
  }
});

test('Nuvio app settings: shared home (phones), TV layout settings kept around ours, hero among the rows sent', () => {
  assert.deepEqual(withSharedAppSettings({ items: [] }, undefined), { items: [] });
  assert.deepEqual(withSharedAppSettings({ items: [], show_catalog_type: true }, { cleanNames: true }), { items: [], show_catalog_type: false });

  const rows = [{ type: 'movie', id: 'pop' }];
  assert.deepEqual(tvAppSettings({}, 'me', rows), {});
  assert.deepEqual(tvAppSettings({ cleanNames: true, addonMeta: true, addonOrder: false, hero: ['movie:pop', 'series:foryou'] }, 'me', rows), {
    catalog_type_suffix_enabled: false,
    catalog_addon_name_enabled: false,
    prefer_external_meta_addon_detail: true,
    follow_addons_order: false,
    hero_section_enabled: true,
    hero_catalog_keys: '["me_movie_pop"]',
    hero_catalog_key: 'me_movie_pop',
  });
  // A hero row not sent to this Nuvio profile is left out.
  assert.deepEqual(tvAppSettings({ hero: ['series:foryou'] }, 'me', rows), {});

  // No layout settings on the TV: nothing written (the TV replaces the whole group).
  assert.equal(mergeTvSettings(null, { follow_addons_order: true }), undefined);
  assert.equal(mergeTvSettings({ version: 1, features: { theme_settings: {} } }, { follow_addons_order: true }), undefined);
  const blob = { version: 1, features: { theme_settings: { t: 1 }, layout_settings: { other: { type: 'int', value: 3 }, follow_addons_order: { type: 'boolean', value: true } } } };
  assert.equal(mergeTvSettings(blob, { follow_addons_order: true })!.changed, false);
  const next = mergeTvSettings(blob, { follow_addons_order: false, hero_catalog_key: 'me_movie_pop' })!;
  assert.equal(next.changed, true);
  assert.deepEqual(next.settings, {
    version: 1,
    features: {
      theme_settings: { t: 1 },
      layout_settings: { other: { type: 'int', value: 3 }, follow_addons_order: { type: 'boolean', value: false }, hero_catalog_key: { type: 'string', value: 'me_movie_pop' } },
    },
  });
});

test('Nuvio app settings in the profile: booleans kept, hero only among its rows, nothing set → no field', () => {
  const base = { name: 'N', catalogs: [{ id: 'pop', type: 'movie', name: 'Pop', source: { kind: 'builtin' } }] };
  assert.equal(validateProfile({ ...base, nuvio: { hero: ['movie:gone'], cleanNames: 'yes' } }).nuvio, undefined);
  assert.deepEqual(validateProfile({ ...base, nuvio: { cleanNames: false, addonOrder: true, hero: ['movie:pop', 'movie:gone'], extra: 1 } }).nuvio, { cleanNames: false, addonOrder: true, hero: ['movie:pop'] });
});
