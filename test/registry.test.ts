import './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveBuiltin } from '../src/catalogs/registry.ts';

test('genre catalogs with variants', () => {
  const b = resolveBuiltin('genre_scifi_toprated_series', 'it-IT')!;
  assert.equal(b.type, 'series');
  assert.equal(b.name, 'Fantascienza: i più votati');
  assert.deepEqual(b.source, { kind: 'tmdb', path: '/discover/tv', params: { sort_by: 'vote_average.desc', 'vote_count.gte': 200, with_genres: '10765' } });
  assert.equal(resolveBuiltin('genre_action_latest_movies', 'en-US')!.name, 'Latest Action');
});

test('studios with underscores in their key, franchises', () => {
  assert.equal(resolveBuiltin('studio_20th_century_latest_movies', 'en')!.source.kind, 'tmdb');
  assert.deepEqual(resolveBuiltin('franchise_batman_movies', 'en')!.source, { kind: 'tmdb_collections', ids: [120794, 263, 948485] });
  assert.equal(resolveBuiltin('franchise_batman_series', 'en'), undefined);
  assert.equal(resolveBuiltin('franchise_mcu_movies', 'en')!.name, 'Marvel Cinematic Universe');
  assert.equal((resolveBuiltin('studio_hbo_series', 'en')!.source as { params: Record<string, unknown> }).params.with_networks, '49');
  assert.equal(resolveBuiltin('studio_new_line_series', 'en'), undefined);
});

test('streaming, originals, charts, networks', () => {
  const s = resolveBuiltin('service_hulu_movies', 'en')!.source as { params: Record<string, unknown> };
  assert.equal(s.params.watch_region, 'US');
  assert.equal(resolveBuiltin('service_netflix_movies', 'en')!.source.kind, 'tmdb');
  const o = resolveBuiltin('service_netflix_originals_series', 'en')!.source as { params: Record<string, unknown> };
  assert.equal(o.params.with_networks, '213');
  assert.deepEqual(resolveBuiltin('chart_prime_movies', 'en')!.source, { kind: 'chart', service: 'prime' });
  assert.equal(resolveBuiltin('service_hulu_latest_series', 'en')!.name, 'Latest Hulu');
  const top = resolveBuiltin('service_crunchyroll_top50_series', 'it')!;
  assert.equal(top.name, 'Crunchyroll: top 50');
  assert.equal((top.source as { maxItems?: number }).maxItems, 50);
  assert.equal((resolveBuiltin('network_pbs_series', 'en')!.source as { params: Record<string, unknown> }).params.with_networks, '14');
});

test('fixed IDs', () => {
  assert.equal(resolveBuiltin('tmdb_trending_series', 'en')!.source.kind, 'tmdb');
  assert.equal(resolveBuiltin('tmdb_now_playing_series', 'en'), undefined);
  assert.deepEqual(resolveBuiltin('trakt_most_watched_series', 'en')!.source, { kind: 'trakt', path: '/shows/watched/weekly' });
  assert.deepEqual(resolveBuiltin('mdblist_2477_movies', 'en')!.source, { kind: 'mdblist', listId: 2477 });
  assert.deepEqual(resolveBuiltin('anime_airing_series', 'en')!.source, { kind: 'anime_airing', days: 7 });
  assert.equal(resolveBuiltin('anime_airing_movies', 'en'), undefined);
  assert.equal(resolveBuiltin('nonsense_movies', 'en'), undefined);
});

test('Xperience IDs are not ours', () => {
  for (const id of ['snoak_netflix_top10_movies', 'streaming_netflix_movies', 'collection_mcu', 'label_hbo_series', 'trending_movies', 'mdblist_list_2477_movies']) {
    assert.equal(resolveBuiltin(id, 'en'), undefined, id);
  }
});
