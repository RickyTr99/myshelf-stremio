import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editDistance, fuzzyQuality, matchQuality, normalize, searchTitles, splitYear, typoQueries } from '../src/sources/search.ts';

const IT = { language: 'it-IT', region: 'IT' };
type Hit = Record<string, unknown> & { id: number };

/** Fake TMDB search: `titles` by query (page 1; `en` for the English pass), people, credits, /find. */
function fakeSearch(o: {
  titles?: (q: string, url: URL) => Hit[];
  people?: Array<{ id: number; name: string; known_for?: Array<{ vote_count?: number; original_language?: string }> }>;
  credits?: Record<number, { cast?: Hit[]; crew?: Hit[] }>;
  find?: Record<string, Hit[]>;
}) {
  return stubFetch((url) => {
    const p = url.pathname.replace('/3', '');
    const q = url.searchParams.get('query') ?? '';
    if (p === '/search/movie' || p === '/search/tv') {
      return { results: url.searchParams.get('page') === '2' ? [] : o.titles?.(q, url) ?? [] };
    }
    if (p === '/search/person') return { results: o.people ?? [] };
    const credits = /^\/person\/(\d+)\/(movie|tv)_credits$/.exec(p);
    if (credits) return o.credits?.[Number(credits[1])] ?? {};
    const find = /^\/find\/(tt\d+)$/.exec(p);
    if (find) return { movie_results: o.find?.[find[1]!] ?? [], tv_results: [] };
    const details = /^\/(movie|tv)\/(\d+)$/.exec(p);
    if (details) return { id: Number(details[2]), title: 'Inception' };
    throw new Error('unexpected ' + p);
  });
}

test('search helpers: normalized match quality and a trailing year', () => {
  assert.equal(normalize("L'Attacco dei Giganti!"), 'l attacco dei giganti');
  assert.equal(matchQuality('gentleman', 'The Gentleman'), 4);
  assert.equal(matchQuality('your name', 'Your Name.'), 4);
  assert.equal(matchQuality('matrix', 'Matrix Reloaded'), 3);
  assert.equal(matchQuality('gentleman', 'The Distinguished Gentleman'), 2);
  assert.equal(matchQuality('the gentleman', 'El Cid'), 0);
  assert.deepEqual(splitYear('Breaking Bad 2008'), { text: 'Breaking Bad', year: 2008 });
  assert.deepEqual(splitYear('The Gentleman (2025)'), { text: 'The Gentleman', year: 2025 });
  assert.deepEqual(splitYear('1917'), { text: '1917' });
  assert.deepEqual(splitYear('Blade Runner 2049'), { text: 'Blade Runner 2049' });
});

test('search: the title asked for before a namesake person and loose TMDB matches', async () => {
  const stub = fakeSearch({
    titles: () => [
      { id: 1, title: 'The Gentleman Bandit', vote_count: 5, popularity: 1 },
      { id: 2, title: 'Il distinto gentiluomo', original_title: 'The Distinguished Gentleman', vote_count: 400, popularity: 3 },
      { id: 3, title: 'The Gentleman', release_date: '1994-01-01', vote_count: 2, popularity: 0.5 },
      { id: 4, title: 'The Gentleman', release_date: '2025-05-01', vote_count: 150, popularity: 20 },
    ],
    // "The Gentleman" is not this person's name: their films stay out.
    people: [{ id: 70, name: 'Gentleman', known_for: [{ vote_count: 90000, original_language: 'en' }] }],
    credits: { 70: { cast: [{ id: 90, vote_count: 9000 }] } },
  });
  try {
    const refs = await searchTitles('movie', 'The Gentleman', IT);
    assert.deepEqual(refs.map((r) => r.tmdb), [4, 3, 2, 1]);
  } finally {
    stub.restore();
  }
});

test('search: a well-known title named as the query before an actor whose surname it is', async () => {
  const stub = fakeSearch({
    titles: () => [{ id: 1, title: 'Dune', release_date: '2021-09-15', vote_count: 14000, popularity: 30 }],
    // Bit parts in big films: more votes than the title, but "dune" is the film.
    people: [{ id: 70, name: 'Nea Dune', known_for: [{ vote_count: 23000, original_language: 'en' }, { vote_count: 8000, original_language: 'en' }] }],
    credits: { 70: { cast: [{ id: 90, title: 'Big Film', vote_count: 23000 }] } },
  });
  try {
    assert.deepEqual((await searchTitles('movie', 'dune', IT)).map((r) => r.tmdb), [1, 90]);
    // The whole name: the person's works first.
    assert.deepEqual((await searchTitles('movie', 'nea dune', IT)).map((r) => r.tmdb), [90, 1]);
  } finally {
    stub.restore();
  }
});

test('search: a year in the query picks that title; an English title counts for the match', async () => {
  const stub = fakeSearch({
    titles: (q, url) => {
      if (url.searchParams.get('language') === 'en-US') return q !== 'attack on titan' ? [] : [{ id: 11, name: 'Attack on Titan: Junior High' }, { id: 12, name: 'Attack on Titan' }];
      if (q === 'attack on titan') {
        return [
          { id: 11, name: 'Attack on Titan: Junior High', vote_count: 300, popularity: 5 },
          { id: 12, name: "L'attacco dei giganti", original_name: '進撃の巨人', vote_count: 300, popularity: 5 },
        ];
      }
      if (url.searchParams.get('first_air_date_year') === '2008') return [{ id: 21, name: 'Breaking Bad', first_air_date: '2008-01-20', vote_count: 10 }];
      if (q === 'Wonder Woman' || q === 'Wonder Woman 1984') {
        return [{ id: 41, name: 'Wonder Woman', first_air_date: '2017-05-30', vote_count: 20000 }, ...(q === 'Wonder Woman' ? [] : [{ id: 42, name: 'Wonder Woman 1984', first_air_date: '2020-12-16', vote_count: 9000 }])];
      }
      if (q === 'Breaking Bad') return [{ id: 22, name: 'Breaking Bad', first_air_date: '2019-01-01', vote_count: 50 }, { id: 21, name: 'Breaking Bad', first_air_date: '2008-01-20', vote_count: 10 }];
      return [];
    },
  });
  try {
    assert.deepEqual((await searchTitles('series', 'attack on titan', IT)).map((r) => r.tmdb), [12, 11]);
    assert.deepEqual((await searchTitles('series', 'Breaking Bad 2008', IT)).map((r) => r.tmdb), [21, 22]);
    assert.deepEqual((await searchTitles('series', 'Wonder Woman 1984', IT)).map((r) => r.tmdb), [42, 41]);
  } finally {
    stub.restore();
  }
});

test('search: anime in their own row and out of the others; IMDb IDs and TMDB links', async () => {
  const stub = fakeSearch({
    titles: () => [
      { id: 31, name: 'One Piece', genre_ids: [16, 10759], original_language: 'ja', vote_count: 5000 },
      { id: 32, name: 'ONE PIECE', genre_ids: [10759], original_language: 'en', vote_count: 900 },
    ],
    find: { tt0133093: [{ id: 603 }] },
  });
  try {
    assert.deepEqual((await searchTitles('series', 'one piece', IT, 'anime')).map((r) => r.tmdb), [31]);
    assert.deepEqual((await searchTitles('series', 'one piece', IT, 'no_anime')).map((r) => r.tmdb), [32]);
    assert.deepEqual((await searchTitles('series', 'one piece', IT, 'all')).map((r) => r.tmdb), [31, 32]);
    assert.deepEqual(await searchTitles('movie', 'tt0133093', IT), [{ type: 'movie', tmdb: 603 }]);
    assert.deepEqual(await searchTitles('movie', 'https://www.imdb.com/title/tt0133093/', IT), [{ type: 'movie', tmdb: 603 }]);
    assert.deepEqual(await searchTitles('movie', 'https://www.themoviedb.org/movie/27205-inception', IT), [{ type: 'movie', tmdb: 27205 }]);
    assert.deepEqual(await searchTitles('series', 'https://www.themoviedb.org/movie/27205-inception', IT), []);
  } finally {
    stub.restore();
  }
});

test('search finds the works of a person: local names first, appearances as themselves and talk shows left out', async () => {
  const stub = fakeSearch({
    titles: () => [{ id: 1, vote_count: 3 }],
    people: [
      { id: 70, name: 'Foreign Name', known_for: [{ vote_count: 5000, original_language: 'en' }] },
      { id: 71, name: 'Local Name', known_for: [{ vote_count: 900, original_language: 'it' }] },
      { id: 72, name: 'Unknown Name', known_for: [{ vote_count: 2, original_language: 'it' }] },
    ],
    credits: {
      70: { cast: [{ id: 10, vote_count: 50 }], crew: [{ id: 11, job: 'Director', vote_count: 900 }, { id: 12, job: 'Producer', vote_count: 999 }] },
      71: { cast: [{ id: 20, vote_count: 10 }, { id: 21, vote_count: 80 }, { id: 22, character: 'Self', vote_count: 500 }, { id: 23, genre_ids: [10767], vote_count: 500 }, { id: 1, vote_count: 3 }] },
    },
  });
  try {
    const refs = await searchTitles('movie', 'name', IT);
    assert.deepEqual(refs.map((r) => r.tmdb), [21, 20, 1]);
  } finally {
    stub.restore();
  }
});

test('typo helpers: edit distance, fuzzy match and the queries without the typo', () => {
  assert.equal(editDistance('nosferetu', 'nosferatu'), 1);
  assert.equal(editDistance('nosfreatu', 'nosferatu'), 1);
  assert.equal(editDistance('glad', 'gladiatore'), 6);
  assert.equal(fuzzyQuality('nosferetu', 'Nosferatu'), 4);
  assert.equal(fuzzyQuality('nosferetu', 'Nosferatu il vampiro'), 3);
  assert.equal(fuzzyQuality('il signre degli anelli', "Il Signore degli Anelli - Il ritorno del re"), 3);
  // Too far: short words allow no typo, long ones at most two.
  assert.equal(fuzzyQuality('nosferetu', 'NOSFREAKATU'), 0);
  assert.equal(fuzzyQuality('bat', 'Cat'), 0);
  assert.deepEqual(typoQueries('nosferetu'), ['nosfer', 'nosf']);
  assert.deepEqual(typoQueries('il signre degli anelli'), ['il degli anelli', 'il signre degli', 'il signre anelli']);
  assert.deepEqual(typoQueries('the matirx'), ['the mati']);
  assert.deepEqual(typoQueries('up'), []);
});

test('search: a typo finds the title through a query without it; a right query searches once', async () => {
  const nosferatu = [
    { id: 51, title: 'Nosferatu', release_date: '2024-12-25', vote_count: 4000, popularity: 30 },
    { id: 52, title: 'Nosferatu il vampiro', original_title: 'Nosferatu, eine Symphonie des Grauens', vote_count: 2600, popularity: 5 },
    { id: 53, title: 'NOSFREAKATU', vote_count: 2, popularity: 0.1 },
  ];
  const stub = fakeSearch({
    titles: (q) => {
      if (q === 'nosfer' || q === 'nosf' || q === 'nosferatu') return nosferatu;
      if (q === 'interstelar') return [{ id: 71, title: 'Interstelar', vote_count: 3, popularity: 0.2 }];
      if (q === 'interst') return [{ id: 72, title: 'Interstellar', vote_count: 38000, popularity: 50 }, { id: 71, title: 'Interstelar', vote_count: 3 }];
      if (q === 'pulp') return [{ id: 61, title: 'Pulp Fiction', vote_count: 28000, popularity: 40 }, { id: 62, title: 'Pulp', vote_count: 50 }];
      return [];
    },
  });
  try {
    assert.deepEqual((await searchTitles('movie', 'nosferetu', IT)).map((r) => r.tmdb), [51, 52]);
    assert.deepEqual((await searchTitles('movie', 'pulp fction', IT)).map((r) => r.tmdb), [61]);
    // An unknown title named as typed does not hide the known one a letter away.
    assert.deepEqual((await searchTitles('movie', 'interstelar', IT)).map((r) => r.tmdb), [72, 71]);
    const before = stub.calls.filter((c) => c.startsWith('/3/search/movie')).length;
    await searchTitles('movie', 'nosferatu', IT);
    // Page 1, page 2 and the English titles: no extra query when the titles found are close.
    assert.equal(stub.calls.filter((c) => c.startsWith('/3/search/movie')).length - before, 3);
  } finally {
    stub.restore();
  }
});
