import './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { convertFilters, importXperience, translateId } from '../src/profile/xperience.ts';
import { resolveProfile } from '../src/profile/resolve.ts';
import { validateProfile, ProfileError } from '../src/profile/validate.ts';
import { buildCollections, buildManifest, manifestCatalog } from '../src/addon/manifest.ts';
import { saveProfile, loadProfile } from '../src/profile/store.ts';
import type { Profile } from '../src/types.ts';

const exported = {
  exportType: 'xperienceProfile',
  name: 'Test',
  config: {
    language: 'it',
    home_rows: [
      { catalog_id: 'trending_series', enabled: true, position: 1 },
      { catalog_id: 'tmdb_discover_aaaa_movies', enabled: true, position: 0, custom_name: 'Nuovi' },
      { catalog_id: 'merged_x', enabled: true, position: 2 },
      { catalog_id: 'collection_mcu', enabled: true, position: 2.5 },
      { catalog_id: 'trakt_most_watched_movies', enabled: true, position: 3 },
      { catalog_id: 'tmdb_discover_bbbb_series', enabled: false, position: 4 },
    ],
    merged_catalogs: [{ id: 'merged_x', label: 'Classifica', kind: 'movie', members: ['snoak_netflix_top10_movies', 'snoak_prime_top10_movies'], strategy: 'interleave' }],
    custom_lists: [{ id: 'tmdb_discover_bbbb_series', provider: 'tmdb', label: 'Natura', kind: 'series' }],
    catalog_overrides: { trending_series: { hide_unreleased: true }, genre_war_series: { shuffle: 'daily' } },
    discover_catalogs: {
      tmdb_discover_aaaa_movies: { filters: { withWatchProviders: '8|119', watchRegion: 'IT', voteCountGte: 30 }, sort_by: 'primary_release_date.desc' },
      tmdb_discover_bbbb_series: { filters: { withGenres: '99', withKeywords: '1|2' }, sort_by: 'popularity.desc' },
    },
    collections: [{
      id: 'c1', title: 'Generi', backdropImageUrl: 'https://cdn.xperience-app.com/b.webp', folders: [
        { id: 'f1', title: 'Guerra', coverImageUrl: 'https://cdn.xperience-app.com/covers/x.webp', hideTitle: true, defaultCoverSlug: 'genres.war', titleLogoUrl: 'https://example.org/own.png', catalogSources: [
          { addonId: 'app.other.123', type: 'series', catalogId: 'genre_war_series', genre: null },
          { addonId: 'app.other.123', type: 'movie', catalogId: 'genre_war_movies', genre: null },
        ] },
        { id: 'f2', title: 'Natura', catalogSources: [{ addonId: 'app.other.123', type: 'series', catalogId: 'tmdb_discover_bbbb_series', genre: null }] },
        { id: 'f3', title: 'Trakt only', catalogSources: [{ addonId: 'app.other.123', type: 'movie', catalogId: 'trakt_trending_movies', genre: null }] },
        { id: 'f4', title: 'Netflix', catalogSources: [{ addonId: 'app.other.123', type: 'series', catalogId: 'snoak_latest_netflix_series', genre: null }] },
      ],
    }],
    search: { enabled: true, separate_anime: true },
  },
};

test('translateId maps Xperience IDs to ours', () => {
  assert.equal(translateId('snoak_hbo_top10_series'), 'chart_hbo_series');
  assert.equal(translateId('kb_crunchyroll_top50_series'), 'service_crunchyroll_top50_series');
  assert.equal(translateId('streaming_apple_originals_series'), 'service_apple_originals_series');
  assert.equal(translateId('label_hbo_toprated_movies'), 'studio_hbo_toprated_movies');
  assert.equal(translateId('studio_dc_dceu_movies'), 'franchise_dceu_movies');
  assert.equal(translateId('studio_marvel_animation_series'), 'studio_marvel_animation_series');
  assert.equal(translateId('discover_all_series'), 'tmdb_all_series');
  assert.equal(translateId('tmdb_popular_movies'), 'tmdb_popular_movies');
  assert.equal(translateId('xperience.search.anime'), 'myshelf.search.anime');
});

test('convertFilters maps camelCase filters to TMDB parameters', () => {
  assert.deepEqual(convertFilters({ withWatchProviders: '8|119', watchRegion: 'IT', voteCountGte: 30, releaseDateGte: '2020-01-01' }, 'series', 'primary_release_date.desc'), {
    with_watch_providers: '8|119', watch_region: 'IT', 'vote_count.gte': 30, 'first_air_date.gte': '2020-01-01',
    sort_by: 'first_air_date.desc', 'first_air_date.lte': '$today',
  });
  assert.deepEqual(convertFilters({ year: 2001, voteAverageLte: 9 }, 'movie'), { primary_release_year: 2001, 'vote_average.lte': 9 });
});

test('Xperience import keeps order, names, overrides and collection-only settings', () => {
  const p = validateProfile(importXperience(exported));
  assert.equal(p.language, 'it-IT');
  assert.equal(p.region, 'IT');
  assert.deepEqual(p.catalogs.map((c) => c.id), ['nuovi_movies', 'tmdb_trending_series', 'classifica_movies', 'franchise_mcu_movies', 'trakt_most_watched_movies', 'natura_series', 'genre_war_series']);
  assert.deepEqual((p.catalogs[2].source as { members: string[] }).members, ['chart_netflix_movies', 'chart_prime_movies']);
  assert.equal(p.catalogs[3].name, 'Marvel Cinematic Universe');
  assert.equal(p.catalogs[0].name, 'Nuovi');
  assert.equal(p.catalogs[1].hideUnreleased, true);
  assert.equal(p.catalogs[5].home, false);
  assert.equal(p.catalogs[5].name, 'Natura');
  assert.equal(p.catalogs[6].shuffle, 'daily');
  assert.equal(p.catalogs[6].home, false);
  // Collections use our IDs and carry no addon ID of Xperience.
  const sources = p.collections![0].folders.flatMap((f) => f.catalogSources);
  assert.deepEqual(sources.map((s) => s.catalogId), ['genre_war_series', 'genre_war_movies', 'natura_series', 'trakt_trending_movies', 'service_netflix_latest_series']);
  assert.ok(sources.every((s) => s.addonId === ''));
  // No reference to Xperience's CDN survives the import; other URLs are kept.
  assert.doesNotMatch(JSON.stringify(p.collections), /xperience-app\.com/);
  assert.equal(p.collections![0].folders[0].coverImageUrl, null);
  assert.equal(p.collections![0].folders[0].defaultCoverSlug, null);
  assert.equal(p.collections![0].folders[0].hideTitle, false);
  assert.equal(p.collections![0].folders[0].titleLogoUrl, 'https://example.org/own.png');
});

test('resolveProfile: hidden catalogs from collections, merged members, missing keys', () => {
  const r = resolveProfile(validateProfile(importXperience(exported)));
  const home = r.catalogs.filter((c) => c.home).map((c) => c.id);
  assert.deepEqual(home, ['nuovi_movies', 'tmdb_trending_series', 'classifica_movies', 'franchise_mcu_movies']);
  assert.ok(r.byKey.has('movie:chart_netflix_movies'));
  assert.ok(r.byKey.has('movie:genre_war_movies'));
  assert.ok(r.byKey.has('series:myshelf.search.anime'));
  assert.deepEqual(r.unavailable.map((u) => u.id).sort(), ['trakt_most_watched_movies', 'trakt_trending_movies']);
});

test('manifest: home rows first, hidden ones require genre, search at the end', () => {
  const sp = saveProfile('t1', validateProfile(importXperience(exported)));
  const lp = loadProfile(sp.token)!;
  const m = buildManifest(lp);
  assert.equal(m.id, 'community.myshelf.t1');
  assert.match(m.version, /^\d+\.\d+\.\d+$/);
  assert.equal(m.catalogs[0].id, 'nuovi_movies');
  assert.deepEqual(m.catalogs[0].extraSupported, ['genre', 'skip']);
  assert.deepEqual(m.catalogs[2].extraSupported, ['skip']); // merged: no genre filter
  const hidden = m.catalogs.find((c) => c.id === 'genre_war_series')!;
  assert.equal(hidden.showInHome, false);
  assert.deepEqual(hidden.extraRequired, ['genre']);
  assert.equal(hidden.extra[0].options![0], 'None');
  assert.equal(m.catalogs.at(-1)!.id, 'myshelf.search.anime');
  assert.deepEqual(m.catalogs.slice(-4).map((c) => `${c.type}:${c.id}`), ['movie:myshelf.search', 'series:myshelf.search', 'movie:myshelf.search.anime', 'series:myshelf.search.anime']);
  assert.deepEqual(manifestCatalog(lp.byKey.get('movie:myshelf.search')!).extraSupported, ['search', 'skip']);
  assert.deepEqual(manifestCatalog(lp.byKey.get('movie:myshelf.search')!).extraRequired, ['search']);
});

test('collections point to this addon and drop unavailable sources', () => {
  const imported = validateProfile(importXperience(exported));
  imported.collections![0]!.homePosition = 2;
  const sp = saveProfile('t2', imported);
  const cols = buildCollections(loadProfile(sp.token)!);
  assert.equal(cols.length, 1);
  // The place in the home is MyShelf's: not in collections.json.
  assert.equal('homePosition' in cols[0], false);
  assert.deepEqual(cols[0].folders.map((f) => f.title), ['Guerra', 'Natura', 'Netflix']);
  assert.ok(cols[0].folders.every((f) => f.catalogSources.every((s) => s.addonId === 'community.myshelf.t2')));
});

test('saveProfile keeps the token and the version when nothing changes', () => {
  const p: Profile = { name: 'Same', language: 'en-US', region: 'US', catalogs: [] };
  const a = saveProfile('same', p);
  const b = saveProfile('same', p);
  assert.equal(a.token, b.token);
  assert.equal(a.updatedAt, b.updatedAt);
});

test('validation errors name the field', () => {
  assert.throws(() => validateProfile({ name: 'x', catalogs: [{ id: 'a b', type: 'movie', source: { kind: 'tmdb', path: '/x' } }] }), /catalogs\[0\]\.id/);
  assert.throws(() => validateProfile({ name: 'x', catalogs: [{ id: 'a', type: 'film', source: { kind: 'tmdb', path: '/x' } }] }), ProfileError);
  assert.throws(() => validateProfile({ name: 'x', catalogs: [{ id: 'a', type: 'movie', source: { kind: 'merged', members: [] } }] }), /members/);
});

test('collections: IDs, sources and Nuvio enum values are checked, other fields kept', () => {
  const base = { name: 'C', catalogs: [] };
  const folder = { id: 'f1', title: 'F', tileShape: 'LANDSCAPE', focusGifEnabled: false, catalogSources: [{ type: 'movie', catalogId: 'genre_action_movies' }] };
  const ok = validateProfile({ ...base, collections: [{ id: 'c1', title: 'C', viewMode: 'ROWS', pinToTop: true, folders: [folder] }] });
  assert.equal(ok.collections![0].pinToTop, true);
  assert.equal(ok.collections![0].folders[0].focusGifEnabled, false);
  assert.deepEqual(ok.collections![0].folders[0].catalogSources[0], { addonId: '', type: 'movie', catalogId: 'genre_action_movies', genre: null });
  const bad = (cols: unknown, re: RegExp) => assert.throws(() => validateProfile({ ...base, collections: cols }), re);
  bad([{ id: 'c1', title: 'C', folders: [{ ...folder, tileShape: 'PORTRAIT' }] }], /tileShape/);
  bad([{ id: 'c1', title: 'C', viewMode: 'GRID', folders: [] }], /viewMode/);
  bad([{ id: 'c1', title: 'C', homePosition: -1, folders: [] }], /homePosition/);
  bad([{ id: 'c1', title: 'C', homePosition: 1.5, folders: [] }], /homePosition/);
  assert.equal(validateProfile({ ...base, collections: [{ id: 'c1', title: 'C', homePosition: 3, folders: [] }] }).collections![0].homePosition, 3);
  bad([{ id: 'c1', title: 'C', folders: [folder, folder] }], /unique/);
  bad([{ id: 'c1', title: 'C', folders: [{ ...folder, catalogSources: [{ type: 'anime', catalogId: 'x' }] }] }], /catalogSources\[0\]/);
});

test('addon source needs a manifest URL and a catalog ID', async () => {
  const { validateProfile } = await import('../src/profile/validate.ts');
  const p = (source: unknown) => ({ name: 'T', catalogs: [{ id: 'a', type: 'movie', name: 'A', source }] });
  assert.doesNotThrow(() => validateProfile(p({ kind: 'addon', url: 'https://x.example/manifest.json', catalog: 'top' })));
  assert.throws(() => validateProfile(p({ kind: 'addon', url: 'ftp://x', catalog: 'top' })), /source.url/);
  assert.throws(() => validateProfile(p({ kind: 'addon', url: 'https://x.example/manifest.json' })), /source.catalog/);
});

test('a merged row may contain a merged row declared below it', () => {
  const r = resolveProfile(validateProfile({
    name: 'T', language: 'it-IT', region: 'IT',
    catalogs: [
      { id: 'outer', type: 'movie', name: 'Outer', source: { kind: 'merged', members: ['tmdb_trending_movies', 'inner'], strategy: 'sequential' } },
      { id: 'inner', type: 'movie', name: 'Inner', home: false, source: { kind: 'merged', members: ['chart_netflix_movies', 'chart_prime_movies'] } },
      { id: 'loop_a', type: 'movie', name: 'A', source: { kind: 'merged', members: ['loop_b'] } },
      { id: 'loop_b', type: 'movie', name: 'B', source: { kind: 'merged', members: ['loop_a'] } },
    ],
  }));
  const outer = r.byKey.get('movie:outer');
  assert.deepEqual(outer?.source.kind === 'merged' && outer.source.members, ['tmdb_trending_movies', 'inner']);
  assert.ok(r.byKey.has('movie:inner'));
  assert.equal(r.unavailable.some((u) => u.id === 'inner'), false);
  assert.deepEqual(r.unavailable.map((u) => u.id).sort(), ['loop_a', 'loop_b']);
  assert.deepEqual(r.catalogs.slice(0, 2).map((c) => c.id), ['outer', 'inner']);
});
