import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCatalog } from '../src/addon/catalog.ts';
import { cacheDelete } from '../src/cache.ts';
import fs from 'node:fs';
import path from 'node:path';
import { applyCovers, folderCovers } from '../src/addon/covers.ts';
import { coversDir } from '../src/addon/billboard.ts';
import { buildCollections } from '../src/addon/manifest.ts';
import { loadProfile, saveProfile } from '../src/profile/store.ts';
import type { Profile } from '../src/types.ts';

/** Fake TMDB: list endpoints return ids base..base+n, details return a title per id. */
function fakeTmdb(opts: { down?: () => boolean; future?: number[]; noPoster?: number[] } = {}) {
  return stubFetch((url) => {
    if (opts.down?.()) throw new TypeError('fetch failed');
    const p = url.pathname.replace('/3', '');
    const page = Number(url.searchParams.get('page') ?? 1);
    let m: RegExpExecArray | null;
    if ((m = /^\/(movie|tv)\/(\d+)\/watch\/providers$/.exec(p))) {
      // Odd ids on Netflix in Italy, even ones on Prime Video.
      return { results: { IT: { flatrate: [{ provider_id: Number(m[2]) % 2 ? 8 : 119 }] } } };
    }
    if ((m = /^\/(movie|tv)\/(\d+)$/.exec(p))) {
      const id = Number(m[2]);
      const future = opts.future?.includes(id);
      return {
        id,
        title: `Movie ${id}`,
        name: `Show ${id}`,
        overview: url.searchParams.get('language') === 'it-IT' ? `Trama ${id}` : `Plot ${id}`,
        poster_path: opts.noPoster?.includes(id) ? null : `/p${id}.jpg`,
        backdrop_path: `/b${id}.jpg`,
        release_date: future ? '2099-01-01' : '2020-05-01',
        first_air_date: '2019-01-01',
        status: 'Returning Series',
        vote_average: 7.25,
        vote_count: 100,
        genres: [{ id: 28, name: 'Azione' }],
        external_ids: { imdb_id: id === 13 ? null : `tt${1000 + id}` },
        images: { logos: [{ file_path: `/l${id}.png`, iso_639_1: 'en', vote_average: 1 }] },
      };
    }
    const base = p.includes('netflix') || url.searchParams.get('with_watch_providers') === '8' ? 100 : url.searchParams.get('with_watch_providers') === '119' ? 200 : 0;
    const results = Array.from({ length: 20 }, (_, i) => ({ id: base + (page - 1) * 20 + i + 1 }));
    return { page, total_pages: 5, results };
  });
}

function profile(over: Partial<Profile> = {}): Profile {
  return {
    name: 'T', language: 'it-IT', region: 'IT',
    catalogs: [
      { id: 'pop', type: 'movie', name: 'Pop', source: { kind: 'tmdb', path: '/discover/movie', params: { sort_by: 'popularity.desc' } } },
      { id: 'shuf', type: 'movie', name: 'Shuf', shuffle: 'daily', source: { kind: 'tmdb', path: '/discover/movie' } },
      { id: 'hide', type: 'movie', name: 'Hide', hideUnreleased: true, source: { kind: 'tmdb', path: '/discover/movie' } },
      { id: 'mix', type: 'movie', name: 'Mix', source: { kind: 'merged', members: ['chart_netflix_movies', 'chart_prime_movies'] } },
    ],
    ...over,
  };
}

test('catalog: enriched previews, pagination, titles without IMDb ID dropped', async () => {
  const f = fakeTmdb();
  try {
    const lp = loadProfile(saveProfile('c1', profile()).token)!;
    const first = (await getCatalog(lp, 'movie', 'pop', {}))!;
    assert.equal(first.length, 49); // 50 ids, id 13 has no IMDb ID
    assert.deepEqual(first[0], {
      id: 'tt1001', type: 'movie', name: 'Movie 1', poster: 'https://image.tmdb.org/t/p/w500/p1.jpg',
      background: 'https://image.tmdb.org/t/p/w1280/b1.jpg', logo: 'https://image.tmdb.org/t/p/w500/l1.png',
      description: 'Trama 1', releaseInfo: '2020', released: '2020-05-01T00:00:00.000Z', genres: ['Azione'], imdbRating: '7.3',
    });
    const second = (await getCatalog(lp, 'movie', 'pop', { skip: '50' }))!;
    assert.equal(second[0].id, 'tt1051');
    assert.equal(await getCatalog(lp, 'movie', 'nope', {}), undefined);
  } finally {
    f.restore();
  }
});

test('catalog: daily shuffle is stable within the day and differs from the source order', async () => {
  const f = fakeTmdb();
  try {
    const lp = loadProfile(saveProfile('c2', profile()).token)!;
    const a = (await getCatalog(lp, 'movie', 'shuf', {}))!.map((m) => m.id);
    cacheDelete('cat:');
    const b = (await getCatalog(lp, 'movie', 'shuf', {}))!.map((m) => m.id);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a.slice(0, 10), Array.from({ length: 10 }, (_, i) => `tt${1001 + i}`));
  } finally {
    f.restore();
  }
});

test('catalog: hideUnreleased drops future titles', async () => {
  const f = fakeTmdb({ future: [2, 3] });
  cacheDelete('meta:');
  cacheDelete('http:');
  try {
    const lp = loadProfile(saveProfile('c3', profile()).token)!;
    const ids = (await getCatalog(lp, 'movie', 'hide', {}))!.map((m) => m.id);
    assert.ok(!ids.includes('tt1002') && !ids.includes('tt1003') && ids.includes('tt1001'));
  } finally {
    f.restore();
  }
});

test('catalog: titles without a poster are left out of portrait rows, kept in landscape ones', async () => {
  const f = fakeTmdb({ noPoster: [2] });
  cacheDelete('meta:');
  cacheDelete('http:');
  try {
    const lp = loadProfile(saveProfile('c3b', profile({ catalogs: [
      { id: 'pop', type: 'movie', name: 'Pop', source: { kind: 'tmdb', path: '/discover/movie' } },
      { id: 'wide', type: 'movie', name: 'Wide', posterShape: 'landscape', source: { kind: 'tmdb', path: '/discover/movie' } },
    ] })).token)!;
    const ids = (await getCatalog(lp, 'movie', 'pop', {}))!.map((m) => m.id);
    assert.ok(!ids.includes('tt1002') && ids.includes('tt1001'));
    assert.ok((await getCatalog(lp, 'movie', 'wide', {}))!.some((m) => m.id === 'tt1002'));
  } finally {
    f.restore();
    cacheDelete('meta:');
  }
});

test('catalog: merged rows interleave their members', async () => {
  const f = fakeTmdb();
  try {
    const lp = loadProfile(saveProfile('c4', profile()).token)!;
    const ids = (await getCatalog(lp, 'movie', 'mix', {}))!.map((m) => m.id);
    // Charts: trending titles on each service (odd ids Netflix, even Prime), alternated; id 13 has no IMDb ID.
    assert.deepEqual(ids.slice(0, 4), ['tt1001', 'tt1002', 'tt1003', 'tt1004']);
    assert.equal(ids.length, 19);
  } finally {
    f.restore();
  }
});

test('catalog: when every source is down the last good response is served', async () => {
  let down = false;
  const f = fakeTmdb({ down: () => down });
  try {
    const lp = loadProfile(saveProfile('c5', profile()).token)!;
    const good = (await getCatalog(lp, 'movie', 'pop', {}))!;
    assert.equal(good.length, 49);
    down = true;
    // Simulate a new profile version and an empty response/HTTP cache: only "last good" is left.
    cacheDelete('cat:');
    cacheDelete('http:');
    cacheDelete('meta:');
    const lp2 = loadProfile(saveProfile('c5', profile({ name: 'T2' })).token)!;
    const again = (await getCatalog(lp2, 'movie', 'pop', {}))!;
    assert.deepEqual(again, good);
    // A catalog never fetched before has nothing to fall back on: empty, no crash.
    assert.deepEqual(await getCatalog(lp2, 'movie', 'hide', {}), []);
  } finally {
    f.restore();
  }
});

test('collections: folders without an image get distinct covers drawn by MyShelf', async () => {
  const sharp = (await import('sharp')).default;
  const jpeg = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#345' } }).jpeg().toBuffer();
  // A logo with transparency (white text-like bar on a transparent canvas).
  const logo = await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: { create: { width: 300, height: 60, channels: 4, background: '#e50914' } }, left: 50, top: 30 }]).png().toBuffer();
  // One stub serving both the fake TMDB API and the images.
  const api = fakeTmdb();
  const apiFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    if (url.host === 'image.tmdb.org') return new Response(url.pathname.endsWith('.png') ? logo : jpeg);
    if (url.pathname === '/3/network/213/images') return Response.json({ logos: [{ file_path: '/netflix.png', file_type: '.png', vote_average: 5 }] });
    if (/\/3\/(company|network)\/\d+\/images/.test(url.pathname)) return Response.json({ logos: [] });
    return apiFetch(input, init);
  }) as typeof fetch;
  try {
    const src = (catalogId: string, type = 'movie') => [{ addonId: '', type, catalogId, genre: null }];
    const lp = loadProfile(saveProfile('c6', profile({
      collections: [{ id: 'c', title: 'C', folders: [
        { id: 'a', title: 'Azione', catalogSources: src('pop'), tileShape: 'LANDSCAPE' },
        { id: 'b', title: 'B', catalogSources: src('pop'), tileShape: 'POSTER' },
        { id: 'c', title: 'Netflix', catalogSources: [...src('pop'), ...src('service_netflix_movies')] },
        { id: 'd', title: 'D', catalogSources: src('pop'), coverEmoji: '🎬' },
      ] }],
    })).token)!;
    const cols = applyCovers(buildCollections(lp), await folderCovers(lp), 'http://host:7000');
    const [a, b, c, d] = cols[0].folders;
    assert.match(String(a.coverImageUrl), /^http:\/\/host:7000\/covers\/[a-f0-9]{20}\.jpg$/);
    assert.equal(a.heroBackdropUrl, 'https://image.tmdb.org/t/p/w1280/b1.jpg');
    assert.equal(a.hideTitle, true);
    assert.match(String(b.coverImageUrl), /\/p1\.jpg$/); // portrait: plain poster, title visible
    assert.equal(b.hideTitle, false);
    assert.notEqual(c.coverImageUrl, a.coverImageUrl);
    assert.equal(d.coverImageUrl, undefined);
    const meta = await sharp(fs.readFileSync(path.join(coversDir(), String(a.coverImageUrl).split('/').pop()!))).metadata();
    assert.deepEqual([meta.width, meta.height, meta.format], [1280, 720, 'jpeg']);
    // No tileShape = Nuvio's square tile: a square cover.
    const sq = await sharp(fs.readFileSync(path.join(coversDir(), String(c.coverImageUrl).split('/').pop()!))).metadata();
    assert.deepEqual([sq.width, sq.height], [960, 960]);
  } finally {
    globalThis.fetch = apiFetch;
    api.restore();
  }
});

test('catalog: dedupe leaves out the top titles of the rows above, without enriching them', async () => {
  const f = fakeTmdb();
  try {
    const src = { kind: 'tmdb' as const, path: '/discover/movie', params: { sort_by: 'popularity.desc' } };
    const lp = loadProfile(saveProfile('c-dedupe', profile({
      catalogs: [
        { id: 'top', type: 'movie', name: 'Top', source: src },
        { id: 'hidden', type: 'movie', name: 'Hidden', home: false, source: { ...src, params: { with_watch_providers: '8' } } },
        { id: 'shows', type: 'series', name: 'Shows', source: { kind: 'tmdb', path: '/discover/tv' } },
        { id: 'again', type: 'movie', name: 'Again', dedupe: true, source: src },
      ],
    })).token)!;
    cacheDelete('meta:');
    const before = f.calls.length;
    // The row above is built on demand, then the deduplicated row.
    const again = (await getCatalog(lp, 'movie', 'again', {}))!;
    const top = (await getCatalog(lp, 'movie', 'top', {}))!;
    const excluded = new Set(top.slice(0, 20).map((m) => m.id));
    assert.ok(again.every((m) => !excluded.has(m.id)));
    // Top's first 20 are ids 1..21 (13 has no IMDb ID): the deduplicated row starts right after them.
    assert.equal(again[0].id, 'tt1022');
    assert.equal(again.length, 49); // id 13 (no IMDb ID) is still in the source and dropped at enrichment, as usual
    // Each title enriched once: no details call for the titles left out of "again".
    const details = f.calls.slice(before).filter((u) => /^\/3\/movie\/\d+\?/.test(u)).map((u) => u.split('?')[0]);
    assert.equal(details.length, new Set(details).size);
    // Top's page: ids 1..50. "again" adds only what it shows beyond that: 51..70 (13 is known to be missing).
    assert.equal(details.length, 70);
    // Next page continues the deduplicated list.
    const page2 = (await getCatalog(lp, 'movie', 'again', { skip: '50' }))!;
    assert.equal(page2[0].id, 'tt1071');
  } finally {
    f.restore();
  }
});

test('addon source reads another addon\'s catalog, keeps IMDb/TMDB IDs and order', async () => {
  const { listAddon, addonCatalogs } = await import('../src/sources/addon.ts');
  const stub = stubFetch((url) => {
    if (url.pathname === '/x/manifest.json') {
      return { name: 'Other', catalogs: [
        { id: 'top', type: 'movie', name: 'Top' },
        { id: 'find', type: 'movie', extra: [{ name: 'search', isRequired: true }] },
        { id: 'chan', type: 'tv' },
      ] };
    }
    if (url.pathname === '/x/catalog/movie/top.json') return { metas: [{ id: 'tt0000002' }, { id: 'kitsu:1' }, { id: 'tmdb:55' }, { id: 'tt0000002' }] };
    throw new Error('unexpected ' + url.pathname);
  });
  try {
    const refs = await listAddon({ url: 'https://other.example/x/manifest.json', catalog: 'top' }, 'movie');
    assert.deepEqual(refs, [{ type: 'movie', imdb: 'tt0000002' }, { type: 'movie', tmdb: 55 }]);
    const info = await addonCatalogs('https://other.example/x/manifest.json');
    assert.deepEqual(info, { name: 'Other', catalogs: [{ id: 'top', type: 'movie', name: 'Top' }] });
  } finally {
    stub.restore();
  }
});

test('search finds the works of a person: local names first, appearances as themselves and talk shows left out', async () => {
  const { searchTmdb } = await import('../src/sources/tmdb.ts');
  const stub = stubFetch((url) => {
    const p = url.pathname.replace('/3', '');
    if (p === '/search/movie') return { results: [{ id: 1, vote_count: 3 }] };
    if (p === '/search/person') {
      return { results: [
        { id: 70, name: 'Foreign Name', known_for: [{ vote_count: 5000, original_language: 'en' }] },
        { id: 71, name: 'Local Name', known_for: [{ vote_count: 900, original_language: 'it' }] },
        { id: 72, name: 'Unknown Name', known_for: [{ vote_count: 2, original_language: 'it' }] },
      ] };
    }
    if (p === '/person/70/movie_credits') return { cast: [{ id: 10, vote_count: 50 }], crew: [{ id: 11, job: 'Director', vote_count: 900 }, { id: 12, job: 'Producer', vote_count: 999 }] };
    if (p === '/person/71/movie_credits') return { cast: [{ id: 20, vote_count: 10 }, { id: 21, vote_count: 80 }, { id: 22, character: 'Self', vote_count: 500 }, { id: 23, genre_ids: [10767], vote_count: 500 }, { id: 1, vote_count: 3 }] };
    throw new Error('unexpected ' + p);
  });
  try {
    const refs = await searchTmdb('movie', 'name', { language: 'it-IT', region: 'IT' }, false);
    assert.deepEqual(refs.map((r) => r.tmdb), [21, 20, 1]);
  } finally {
    stub.restore();
  }
});
