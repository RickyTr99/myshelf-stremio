import './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { expandDate, isoWeek } from '../src/util/dates.ts';
import { fnv1a, seededShuffle } from '../src/util/random.ts';
import { Limiter, mapLimit } from '../src/util/async.ts';
import { interleave } from '../src/addon/catalog.ts';
import { parseCatalogPath } from '../src/addon/routes.ts';
import { alignEpisodes, alignSpecials } from '../src/meta/imdb.ts';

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

test('alignEpisodes: in order, skipping episodes without a counterpart by air date', () => {
  const ep = (season: number, episode: number, date?: string) => ({ season, episode, date });
  const pairs = (m: Map<{ season: number; episode: number }, { season: number; episode: number }>) =>
    [...m].map(([a, b]) => `${a.season}.${a.episode}>${b.season}.${b.episode}`);
  // TMDB has one episode IMDb lacks (1.2) and IMDb one more at the end, not yet on TMDB.
  const ours = [ep(1, 1, '2024-01-01'), ep(1, 2, '2024-01-08'), ep(1, 3, '2024-01-15'), ep(2, 1, '2025-03-01')];
  const imdb = [ep(1, 1, '2024-01-01T00:00:00Z'), ep(2, 1, '2024-01-16'), ep(3, 1, '2025-03-01'), ep(3, 2, '2025-03-08')];
  assert.deepEqual(pairs(alignEpisodes(ours, imdb)), ['1.1>1.1', '1.3>2.1', '2.1>3.1']);
  assert.deepEqual(pairs(alignEpisodes(ours.slice(0, 2), [ep(1, 1), ep(2, 1)])), ['1.1>1.1', '1.2>2.1']);
  assert.equal(alignEpisodes(ours, []).size, 0);
});

test('alignSpecials: same English title, then a day with one special on each side; otherwise left alone', () => {
  const sp = (episode: number, en?: string, date?: string) => ({ season: 0, episode, en, date });
  const ours = [
    sp(1, 'The Christmas Invasion', '2005-12-25'), sp(2, 'The Attack of the Graske', '2005-12-25'),
    sp(3, '60 Minutes Profile', '2019-04-14'), sp(4, 'Making of', '2020-01-01'), sp(5, 'Gag Reel', '2021-01-01'),
    sp(6, 'Recap', '2022-05-05'), sp(7, 'Recap', '2022-06-06'),
  ];
  const imdb = [
    sp(2, 'The Christmas Invasion', '2005-12-25'), sp(3, 'Attack of the Graske', '2005-12-25'),
    sp(42, '60 Minutes Profile', '2019-04-15'), sp(43, 'The Story So Far', '2019-04-14'),
    sp(9, 'Behind the Scenes', '2020-01-01'), sp(10, 'Bloopers', '2021-01-01'), sp(11, 'Outtakes', '2021-01-01'),
    sp(12, 'Recap', '2022-06-06'), sp(13, 'Recap', '2022-07-07'),
  ];
  const pairs = [...alignSpecials(ours, imdb)].map(([a, b]) => `${a.episode}>${b.episode}`).sort();
  // 5: two IMDb specials that day; 6: two "Recap" on IMDb, neither on its day.
  assert.deepEqual(pairs, ['1>2', '2>3', '3>42', '4>9', '7>12'].sort());
});
