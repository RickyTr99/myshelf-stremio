import './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandDate, isoWeek } from '../src/util/dates.ts';
import { fnv1a, seededShuffle } from '../src/util/random.ts';
import { Limiter, mapLimit } from '../src/util/async.ts';
import { interleave } from '../src/addon/catalog.ts';
import { parseCatalogPath } from '../src/addon/routes.ts';
import { imdbNumbering } from '../src/meta/imdb.ts';

test('expandDate handles relative dates', () => {
  const now = new Date('2026-11-25T10:00:00Z');
  assert.equal(expandDate('$today', now), '2026-11-25');
  assert.equal(expandDate('$today-30d', now), '2026-10-26');
  assert.equal(expandDate('$today+1w', now), '2026-12-02');
  assert.equal(expandDate('$today-3m', now), '2026-08-25');
  assert.equal(expandDate('$today-1y', now), '2025-11-25');
  assert.equal(expandDate('2020-01-01', now), '2020-01-01');
});

test('isoWeek', () => {
  assert.equal(isoWeek(new Date('2026-11-25T00:00:00Z')), '2026-W48');
  assert.equal(isoWeek(new Date('2027-01-01T00:00:00Z')), '2026-W53');
});

test('fnv1a matches the reference value', () => {
  assert.equal(fnv1a('a'), 0xe40c292c);
});

test('seededShuffle is stable per seed and keeps all items', () => {
  const items = Array.from({ length: 50 }, (_, i) => i);
  const a = seededShuffle(items, '2026-11-25:x');
  assert.deepEqual(a, seededShuffle(items, '2026-11-25:x'));
  assert.notDeepEqual(a, seededShuffle(items, '2026-11-26:x'));
  assert.notDeepEqual(a, items);
  assert.deepEqual([...a].sort((x, y) => x - y), items);
});

test('interleave alternates lists of different lengths', () => {
  assert.deepEqual(interleave([[1, 2, 3], [10], [20, 21]]), [1, 10, 20, 2, 21, 3]);
});

test('parseCatalogPath', () => {
  assert.deepEqual(parseCatalogPath('genre_action_movies.json'), { id: 'genre_action_movies', extra: {} });
  assert.deepEqual(parseCatalogPath('myshelf.search/search=naruto%20shippuden.json'), { id: 'myshelf.search', extra: { search: 'naruto shippuden' } });
  assert.deepEqual(parseCatalogPath('x/genre=Science%20Fiction&skip=50.json'), { id: 'x', extra: { genre: 'Science Fiction', skip: '50' } });
  assert.equal(parseCatalogPath('x'), undefined);
});

test('mapLimit keeps order; Limiter caps concurrency', async () => {
  const lim = new Limiter(2, 1000);
  let active = 0;
  let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5], 5, (n) =>
    lim.run(async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 2;
    }),
  );
  assert.deepEqual(out, [2, 4, 6, 8, 10]);
  assert.equal(peak, 2);
});

test('imdbNumbering: same-size seasons in order; the whole show in order when only the total matches', async () => {
  const ep = (season: number, episode: number) => ({ season, episode });
  const imdb = (season: number, episode: number, tconst = 0) => ({ season, episode, tconst });
  const show = (m: Map<{ season: number; episode: number }, { season: number; episode: number }>) =>
    [...m].map(([a, b]) => `${a.season}.${a.episode}>${b.season}.${b.episode}`).sort();
  // TMDB season 1 is IMDb seasons 1 and 2; season 2 is IMDb's 3. No TMDB lookups (no TMDB id): order of the whole show.
  const ours = [ep(0, 1), ep(1, 1), ep(1, 2), ep(1, 3), ep(2, 1)];
  const theirs = [imdb(1, 1), imdb(1, 2), imdb(2, 1), imdb(3, 1)];
  assert.deepEqual(show(await imdbNumbering(ours, 'tt1', undefined, theirs)), ['1.1>1.1', '1.2>1.2', '1.3>2.1', '2.1>3.1']);
  // Same seasons on both: our numbers stay, even if a season has a different number of episodes.
  assert.equal((await imdbNumbering([ep(1, 1), ep(2, 1), ep(2, 2)], 'tt1', undefined, [imdb(1, 1), imdb(2, 1)])).size, 0);
  // More seasons on IMDb, totals differ, no TMDB lookups: only the season of the same size is paired.
  assert.deepEqual(show(await imdbNumbering([ep(1, 1), ep(2, 1), ep(2, 2)], 'tt1', undefined, [imdb(1, 1), imdb(2, 1), imdb(3, 1), imdb(3, 2)])), ['1.1>1.1']);
  assert.equal((await imdbNumbering(ours, 'tt1', undefined, [])).size, 0);
  // IMDb lists seasons not out yet (totals far apart): our numbers stay.
  const future = [1, 2, 3, 4, 5].map((e) => imdb(3, e));
  assert.equal((await imdbNumbering([ep(1, 1), ep(2, 1)], 'tt1', undefined, [imdb(1, 1), imdb(2, 1), ...future])).size, 0);
});

test('cachePrune: by lifetime + 7 days, without one after 30 days, last good answers up to 6 months', async () => {
  const { cacheSet, cachePrune, cacheGet } = await import('../src/cache.ts');
  const { getDb } = await import('../src/db.ts');
  const age = (key: string, days: number) =>
    getDb().prepare('UPDATE cache SET updated_at = ? WHERE key = ?').run(Date.now() - days * 86400_000, key);
  for (const k of ['lg:p:old', 'lg:p:recent', 'x:old', 'x:recent']) cacheSet(k, 1);
  cacheSet('t:short', 1, 3600);
  cacheSet('t:grace', 1, 3600);
  cacheSet('t:long', 1, 30 * 86400);
  age('lg:p:old', 200);
  age('lg:p:recent', 100);
  age('x:old', 40);
  age('x:recent', 20);
  age('t:short', 8);
  age('t:grace', 6);
  age('t:long', 20);
  cachePrune();
  assert.equal(cacheGet('lg:p:old'), undefined);
  assert.ok(cacheGet('lg:p:recent'));
  assert.equal(cacheGet('x:old'), undefined);
  assert.ok(cacheGet('x:recent'));
  assert.equal(cacheGet('t:short'), undefined);
  assert.ok(cacheGet('t:grace'));
  assert.ok(cacheGet('t:long'));
});

test('cachePrune: over the size limit the least recently refreshed entries go, last good answers last', async () => {
  const { cacheSet, cachePrune, cacheGet, cacheBytes, cacheDelete } = await import('../src/cache.ts');
  const { getDb } = await import('../src/db.ts');
  for (const p of ['lg:', 'x:', 't:', 'big:']) cacheDelete(p);
  const big = 'a'.repeat(10_000);
  for (const [k, days] of [['lg:p:a', 5], ['big:1', 3], ['big:2', 2], ['big:3', 1]] as const) {
    cacheSet(k, big);
    getDb().prepare('UPDATE cache SET updated_at = ? WHERE key = ?').run(Date.now() - days * 86400_000, k);
  }
  cachePrune(cacheBytes() - 15_000);
  assert.equal(cacheGet('big:1'), undefined);
  assert.equal(cacheGet('big:2'), undefined);
  assert.ok(cacheGet('big:3'));
  assert.ok(cacheGet('lg:p:a'));
});

test('charts skip Japanese anime and kids/talk shows except on anime services', async () => {
  const { chartable } = await import('../src/sources/chart.ts');
  const anime = { id: 1, genre_ids: [16, 10759], original_language: 'ja', origin_country: ['JP'] };
  assert.equal(chartable(anime, 'series', false), false);
  assert.equal(chartable(anime, 'series', true), true);
  assert.equal(chartable({ id: 2, genre_ids: [16, 35], original_language: 'en' }, 'series', false), true);
  assert.equal(chartable({ id: 3, genre_ids: [10762] }, 'series', false), false);
  assert.equal(chartable({ id: 3, genre_ids: [10762] }, 'movie', false), true);
  assert.equal(chartable({ id: 4, genre_ids: [18] }, 'series', false), true);
});
