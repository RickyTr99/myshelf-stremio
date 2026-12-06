import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildServer } from '../src/server.ts';
import { cacheSet } from '../src/cache.ts';
import { computeForYou, forYouRow, viewerPeriod, type ForYou } from '../src/foryou/index.ts';
import { BECAUSE_ROWS, LIBRARY_SEEDS_PER_TYPE, becauseSeeds, fameFactor, genreFactor, genreProfile, pickSeeds, qualityFactor, scoreCandidates, seedReliability, type SeedLists } from '../src/foryou/score.ts';
import { getViewer, viewerFor } from '../src/foryou/viewers.ts';
import { mergeAddons, type WatchHistory } from '../src/nuvio.ts';
import { saveProfile } from '../src/profile/store.ts';
import type { Profile } from '../src/types.ts';

const DAY = 86400_000;
const NOW = Date.parse('2026-12-01T12:00:00Z');
const empty: WatchHistory = { watched: [], progress: [], library: [] };

test('seeds: recent and finished titles weigh more, a series counts once, abandoned films not at all', () => {
  const seeds = pickSeeds({
    watched: [
      { id: 'tt1', type: 'movie', at: NOW - DAY },
      { id: 'tt2', type: 'movie', at: NOW - 120 * DAY },
      ...[1, 2, 3, 4, 5].map((e) => ({ id: 'tt9', type: 'series', season: 1, episode: e, at: NOW - e * DAY })),
      { id: 'tt8', type: 'series', season: 1, episode: 1, at: NOW - DAY },
    ],
    progress: [
      { id: 'tt3', type: 'movie', position: 10, duration: 100, at: NOW },
      { id: 'tt4', type: 'movie', position: 60, duration: 100, at: NOW },
    ],
    library: [{ id: 'tt5', type: 'movie', at: NOW }],
  }, NOW);
  const w = Object.fromEntries(seeds.map((s) => [s.id, s.weight]));
  assert.deepEqual(seeds.filter((s) => s.type === 'movie' && s.from === 'watched').map((s) => s.id), ['tt1', 'tt4', 'tt2']);
  // Saved and not started: a library seed, with less weight.
  assert.deepEqual(seeds.filter((s) => s.from === 'library').map((s) => [s.id, s.weight]), [['tt5', 0.5]]);
  // 120 days = two half-lives.
  assert.ok(Math.abs(w.tt2! / w.tt1! - 0.5 ** (119 / 60)) < 1e-9);
  // Five episodes weigh more than one.
  assert.ok(w.tt9! > w.tt8!);
  assert.equal(seeds.filter((s) => s.id === 'tt9').length, 1);
});

test('library seeds: a sample per day, different with each salt, recent saves more likely, started titles left out', () => {
  const library = Array.from({ length: 60 }, (_, i) => ({ id: `tt${1000 + i}`, type: 'movie', at: NOW - i * 30 * DAY }));
  const h: WatchHistory = { ...empty, watched: [{ id: 'tt1000', type: 'movie', at: NOW }], library };
  const lib = (salt: string) => pickSeeds(h, NOW, salt).filter((s) => s.from === 'library').map((s) => s.id);
  const a = lib('2026-12-01:v');
  assert.equal(a.length, LIBRARY_SEEDS_PER_TYPE);
  assert.ok(!a.includes('tt1000'));
  assert.deepEqual(lib('2026-12-01:v'), a);
  assert.notDeepEqual(lib('2026-12-02:v'), a);
  // Over many days, saves of the last year come up far more than those of five years ago.
  let recent = 0;
  let old = 0;
  for (let d = 0; d < 200; d++) for (const id of lib(`d${d}`)) Number(id.slice(2)) - 1000 < 12 ? recent++ : Number(id.slice(2)) - 1000 >= 48 && old++;
  assert.ok(recent > old * 3, `${recent} vs ${old}`);
});

test('because you watched: watched seeds only, drawn per salt, at most BECAUSE_ROWS', () => {
  const watched = Array.from({ length: 12 }, (_, i) => ({ id: `tt${i + 1}`, type: 'movie', at: NOW - i * DAY }));
  const seeds = pickSeeds({ ...empty, watched, library: [{ id: 'tt99', type: 'movie', at: NOW }] }, NOW, 's');
  const b = becauseSeeds(seeds, 'movie', 'x');
  assert.equal(b.length, BECAUSE_ROWS);
  assert.ok(b.every((s) => s.from === 'watched'));
  assert.deepEqual(becauseSeeds(seeds, 'movie', 'x'), b);
  assert.ok([1, 2, 3, 4, 5].some((d) => becauseSeeds(seeds, 'movie', `y${d}`)[0]!.id !== b[0]!.id));
  assert.deepEqual(becauseSeeds(seeds, 'series', 'x'), []);
});

test('candidates: summed over seeds, excluded and unreleased left out, one seed does not fill the row', () => {
  const hit = (id: number, votes = 500, date = '2020-01-01') => ({ id, vote_count: votes, release_date: date });
  const lists: SeedLists[] = [
    { tmdb: 1, weight: 1, recommendations: [hit(10), hit(11), hit(12), hit(13), hit(99), hit(98, 500, '2027-05-01'), hit(97, 3)], similar: [] },
    { tmdb: 2, weight: 0.6, recommendations: [hit(20), hit(13)], similar: [hit(21)] },
  ];
  const picks = scoreCandidates(lists, new Set([99]), '2026-12-01');
  const ids = picks.map((p) => p.tmdb);
  // Suggested by both seeds: first.
  assert.equal(ids[0], 13);
  assert.ok(!ids.includes(99) && !ids.includes(98) && !ids.includes(97));
  // Anime are left out.
  assert.deepEqual(scoreCandidates([{ tmdb: 1, weight: 1, recommendations: [{ ...hit(50), genre_ids: [16], original_language: 'ja' }, { ...hit(51), genre_ids: [16], original_language: 'en' }], similar: [] }], new Set(), '2026-12-01').map((p) => p.tmdb), [51]);
  // Seed 2's own pick comes before seed 1's fourth one (spread across seeds).
  assert.ok(ids.indexOf(20) < ids.indexOf(12));
  assert.equal(picks.find((p) => p.tmdb === 20)?.because, 2);
  assert.ok(fameFactor(100_000) < fameFactor(1000));
  assert.equal(fameFactor(1000), 1);
  assert.ok(fameFactor(50) < fameFactor(500));
  assert.equal(qualityFactor({ id: 1, release_date: '2020-01-01', vote_average: 7 }, '2026-12-01'), 1);
  assert.equal(qualityFactor({ id: 1, release_date: '1973-01-01', vote_average: 5 }, '2026-12-01'), 0.25);
});

test('candidates: little-known seeds count less, genres the viewer watches count more', () => {
  assert.equal(seedReliability(undefined), 1);
  assert.equal(seedReliability(5000), 1);
  assert.ok(seedReliability(90) < 0.7);
  const hit = (id: number, genre: number) => ({ id, vote_count: 500, release_date: '2020-01-01', genre_ids: [genre] });
  const lists: SeedLists[] = [
    { tmdb: 1, weight: 1, votes: 50, genres: [35, 10751], recommendations: [hit(10, 35)], similar: [] },
    { tmdb: 2, weight: 1, votes: 5000, genres: [28], recommendations: [hit(20, 28)], similar: [] },
    { tmdb: 3, weight: 1, votes: 5000, genres: [28, 53], recommendations: [hit(30, 28)], similar: [] },
  ];
  const profile = genreProfile(lists);
  assert.ok(Math.abs(profile.get(28)! - 2 / 3) < 1e-9);
  assert.ok(genreFactor(hit(0, 28), profile) > genreFactor(hit(0, 35), profile));
  assert.equal(genreFactor(hit(0, 99), profile), 0.6);
  assert.equal(genreFactor({ id: 0 }, profile), 1);
  // Same rank, but the action picks win over the comedy from a little-known seed.
  assert.equal(scoreCandidates(lists, new Set(), '2026-12-01').at(-1)?.tmdb, 10);
});

test('computeForYou: history IDs mapped to TMDB, recommendations per seed, watched titles left out', async () => {
  const f = stubFetch((url) => {
    if (url.pathname === '/3/find/tt100') return { movie_results: [{ id: 100 }], tv_results: [] };
    if (url.pathname === '/3/find/tt200') return { movie_results: [], tv_results: [{ id: 200 }] };
    if (url.pathname === '/3/movie/100/recommendations') return { results: [{ id: 101, vote_count: 900, release_date: '2010-01-01' }, { id: 300, vote_count: 900, release_date: '2011-01-01' }] };
    if (url.pathname === '/3/movie/400') return { id: 400, genres: [{ id: 16 }], original_language: 'ja' };
    if (url.pathname === '/3/movie/500') return { id: 500, genres: [{ id: 16 }], original_language: 'en', runtime: 8 };
    if (url.pathname === '/3/movie/500/recommendations') return { results: [{ id: 501, vote_count: 900, release_date: '2010-01-01' }] };
    if (url.pathname === '/3/movie/400/recommendations') return { results: [{ id: 401, vote_count: 900, release_date: '2010-01-01' }] };
    if (url.pathname === '/3/tv/200/recommendations') return { results: [{ id: 201, vote_count: 900, first_air_date: '2015-01-01' }] };
    if (/\/similar$/.test(url.pathname)) return { results: [] };
    throw new Error(`unexpected ${url.pathname}`);
  });
  try {
    const r = await computeForYou({
      ...empty,
      watched: [{ id: 'tt100', type: 'movie', at: NOW }, { id: 'tt200', type: 'series', season: 1, episode: 1, at: NOW }, { id: 'tmdb:300', type: 'movie', at: NOW - 400 * DAY }, { id: 'tmdb:400', type: 'movie', at: NOW }, { id: 'tmdb:500', type: 'movie', at: NOW }],
    }, NOW);
    assert.deepEqual(r.movie.map((p) => p.tmdb), [101]);
    assert.deepEqual(r.series.map((p) => p.tmdb), [201]);
    // The anime seed (400) and the short (500) suggest nothing.
    assert.equal(r.seeds, 5);
    // Because you watched: one row per seed with suggestions, its own titles.
    assert.deepEqual(r.because?.movie.map((b) => [b.seed, b.picks.map((p) => p.tmdb)]), [[100, [101]]]);
    assert.deepEqual(r.because?.series.map((b) => b.seed), [200]);
    // A reroll leaves out the titles shown before.
    const again = await computeForYou({ ...empty, watched: [{ id: 'tt100', type: 'movie', at: NOW }] }, NOW, 'r', { movie: [101], series: [] });
    assert.deepEqual(again.movie.map((p) => p.tmdb), [300]);
  } finally {
    f.restore();
  }
});

test('addons: the viewer URL replaces an install without it, in place; other copies dropped', () => {
  const other = { url: 'https://other/manifest.json', enabled: true, sort_order: 1 };
  const next = mergeAddons([{ url: 'https://h/TOK/manifest.json', enabled: true, sort_order: 0 }, other], 'https://h/TOK/v/V1/manifest.json', 'TOK', 'V1');
  assert.deepEqual(next?.map((a) => a.url), ['https://h/TOK/v/V1/manifest.json', 'https://other/manifest.json']);
  assert.equal(mergeAddons([{ url: 'http://lan/TOK/v/V1/manifest.json', enabled: true, sort_order: 0 }], 'https://h/TOK/v/V1/manifest.json', 'TOK', 'V1'), undefined);
  const dup = mergeAddons([{ url: 'https://h/TOK/v/V2/manifest.json', sort_order: 0 }, { url: 'https://h/TOK/manifest.json', sort_order: 1 }, other], 'https://h/TOK/v/V1/manifest.json', 'TOK', 'V1');
  assert.deepEqual(dup?.map((a) => [a.url, a.sort_order]), [['https://h/TOK/v/V1/manifest.json', 0], ['https://other/manifest.json', 1]]);
});

test('addon URLs: "For you" rows only with a viewer, different per viewer, never in collections', async () => {
  const profile: Profile = {
    name: 'Viewers', language: 'en-US', region: 'US',
    catalogs: [
      { id: 'foryou_movies', type: 'movie', name: '', source: { kind: 'builtin' } },
      { id: 'foryou_because_1_movies', type: 'movie', name: '', source: { kind: 'builtin' } },
      { id: 'because2', type: 'movie', name: 'B2', source: { kind: 'foryou', because: 2 } },
      { id: 'pop', type: 'movie', name: 'Popular', source: { kind: 'tmdb', path: '/movie/popular' } },
    ],
    collections: [{ id: 'c', title: 'C', folders: [{ id: 'f', title: 'F', catalogSources: [{ addonId: '', type: 'movie', catalogId: 'foryou_movies', genre: null }, { addonId: '', type: 'movie', catalogId: 'pop', genre: null }] }] }],
  };
  const sp = saveProfile('viewers', profile);
  const v1 = viewerFor('acc', 1);
  const v2 = viewerFor('acc', 2);
  assert.equal(viewerFor('acc', 1), v1);
  assert.equal(getViewer(v2)?.profile, 2);
  const picks = (ids: number[]): ForYou => ({ at: Date.now(), movie: ids.map((tmdb) => ({ tmdb, score: 1, because: 0 })), series: [], watched: 1, seeds: 1 });
  cacheSet(`fy:${v1}`, { ...picks([1, 2]), because: { movie: [{ seed: 7, picks: [{ tmdb: 8, score: 1, because: 7 }] }], series: [] } });
  cacheSet(`fy:${v2}`, picks([3]));
  const f = stubFetch((url) => {
    const m = /^\/3\/movie\/(\d+)$/.exec(url.pathname);
    if (m) return { id: Number(m[1]), title: `Film ${m[1]}`, poster_path: '/p.jpg', imdb_id: `tt${m[1]}`, release_date: '2020-01-01' };
    if (url.pathname === '/3/movie/popular') return { page: 1, total_pages: 1, results: [{ id: 50 }] };
    throw new Error(`unexpected ${url.pathname}`);
  });
  const app = buildServer();
  try {
    const ids = async (path: string) => (await app.inject(path)).json<{ catalogs?: Array<{ id: string }>; metas?: Array<{ id: string }> }>();
    assert.deepEqual((await ids(`/${sp.token}/manifest.json`)).catalogs!.filter((c) => !c.id.startsWith('myshelf.')).map((c) => c.id), ['pop']);
    // Because you watched: named after the day's title; a row without one today is left out.
    const m1 = (await app.inject(`/${sp.token}/v/${v1}/manifest.json`)).json<{ catalogs: Array<{ id: string; name: string }> }>();
    assert.deepEqual(m1.catalogs.filter((c) => !c.id.startsWith('myshelf.')).map((c) => [c.id, c.name]), [['foryou_movies', 'For You'], ['foryou_because_1_movies', 'Because You Watched Film 7'], ['pop', 'Popular']]);
    assert.deepEqual((await ids(`/${sp.token}/v/${v2}/manifest.json`)).catalogs!.filter((c) => !c.id.startsWith('myshelf.')).map((c) => c.id), ['foryou_movies', 'pop']);
    assert.deepEqual((await ids(`/${sp.token}/v/${v1}/catalog/movie/foryou_because_1_movies.json`)).metas!.map((m) => m.id), ['tt8']);
    assert.deepEqual((await ids(`/${sp.token}/v/${v1}/catalog/movie/foryou_movies.json`)).metas!.map((m) => m.id), ['tt1', 'tt2']);
    assert.deepEqual((await ids(`/${sp.token}/v/${v2}/catalog/movie/foryou_movies.json`)).metas!.map((m) => m.id), ['tt3']);
    const none = await app.inject(`/${sp.token}/catalog/movie/foryou_movies.json`);
    assert.deepEqual(none.json().metas, []);
    // An empty answer is not kept by the client.
    assert.equal(none.headers['cache-control'], 'no-store');
    // An unknown viewer: shared rows only, no error.
    assert.deepEqual((await ids(`/${sp.token}/v/AAAAAAAAAAAAAAAA/catalog/movie/pop.json`)).metas!.map((m) => m.id), ['tt50']);
    const cols = (await app.inject(`/${sp.token}/collections.json`)).json<Array<{ folders: Array<{ catalogSources: Array<{ catalogId: string }> }> }>>();
    assert.deepEqual(cols[0]!.folders[0]!.catalogSources.map((s) => s.catalogId), ['pop']);
  } finally {
    f.restore();
    await app.close();
  }
});

test('for you rows: each keeps its titles for its own period; a reroll renews them all; the viewer follows the shortest', () => {
  const v = viewerFor('acc-period', 1);
  const at = Date.now() - 3600_000;
  const result = (t: number, ids: number[], reroll = false): ForYou => ({
    at: t, movie: ids.map((tmdb) => ({ tmdb, score: 1, because: 0 })), series: [], watched: 1, seeds: 1,
    because: { movie: [{ seed: ids[0]!, picks: [] }], series: [] }, ...(reroll ? { reroll: true } : {}),
  });
  cacheSet(`fy:${v}`, result(at, [1]));
  const short = { key: 'p:movie:a', type: 'movie' as const, hours: 6 };
  const long = { key: 'p:movie:b', type: 'movie' as const, hours: 168 };
  const now = at + 1000;
  assert.deepEqual(forYouRow(v, short, now).picks, [1]);
  assert.deepEqual(forYouRow(v, long, now).picks, [1]);
  assert.equal(viewerPeriod(v, now), 6);
  // New picks 7 hours later: the 6-hour row takes them, the weekly one keeps its titles.
  cacheSet(`fy:${v}`, result(at + 7 * 3600_000, [2]));
  const later = at + 7 * 3600_000 + 1000;
  assert.deepEqual(forYouRow(v, short, later).picks, [2]);
  assert.deepEqual(forYouRow(v, long, later).picks, [1]);
  // The editor's refresh: every row at once.
  cacheSet(`fy:${v}`, result(later + 1000, [3], true));
  assert.deepEqual(forYouRow(v, long, later + 2000).picks, [3]);
  assert.equal(forYouRow(v, { ...long, key: 'p:movie:c', because: 1 }, later + 2000).seed, 3);
});
