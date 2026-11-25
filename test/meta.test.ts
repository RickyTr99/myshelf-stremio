import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexAnimeList, showMapping } from '../src/anime/mapping.ts';
import { cacheDelete } from '../src/cache.ts';
import { getMeta } from '../src/meta/index.ts';
import { indexImdbEpisodes } from '../src/imdb/episodes.ts';
import { buildServer } from '../src/server.ts';
import { saveProfile } from '../src/profile/store.ts';
import { setKey } from '../src/secrets.ts';

const ctx = { language: 'it-IT', region: 'IT' };

// Show 1: one Kitsu entry for the whole show (2 seasons of 3 episodes, the entry has 5: episode 6 stays tt).
// Show 2: one entry per season, season 2 split in two parts (the second starts after episode 2).
// Show 3: not an anime.
indexAnimeList([
  { type: 'TV', kitsu_id: 100, anidb_id: 4000, imdb_id: ['tt0000001'], themoviedb_id: { tv: 1 }, tvdb_id: 11 },
  { type: 'MOVIE', kitsu_id: 101, imdb_id: ['tt0000101'], themoviedb_id: { tv: 1 }, tvdb_id: 11, season: { tmdb: 0, tvdb: 0 } },
  { type: 'TV', kitsu_id: 200, mal_id: 2000, anilist_id: 3000, imdb_id: ['tt0000002'], themoviedb_id: { tv: 2 }, tvdb_id: 22, season: { tmdb: 1, tvdb: 1 } },
  { type: 'TV', kitsu_id: 201, imdb_id: ['tt0000002'], themoviedb_id: { tv: 2 }, tvdb_id: 22, season: { tmdb: 2, tvdb: 2 } },
  { type: 'TV', kitsu_id: 202, imdb_id: ['tt0000002'], themoviedb_id: { tv: 2 }, tvdb_id: 22, season: { tmdb: 2, tvdb: 2 }, episode_offset: { tmdb: 2, tvdb: 1 } },
]);

// IMDb numbering of show 3: TMDB season 1 is IMDb seasons 1 (2 episodes) and 2 (1), TMDB season 2 is IMDb season 3,
// which has one more episode (so the totals differ and each episode is looked up by its IMDb ID).
indexImdbEpisodes([[3, 1, 1, 9000011], [3, 1, 2, 9000012], [3, 2, 1, 9000021], [3, 3, 1, 9000031], [3, 3, 2, 9000032], [3, 3, 3, 9000033], [3, 3, 4, 9000034]]);

let tvdbDown = false;

function fakeTmdb() {
  return stubFetch((url) => {
    const p = url.pathname.replace('/3', '');
    const it = url.searchParams.get('language') === 'it-IT';
    let m: RegExpExecArray | null;
    if (url.host === 'api.mdblist.com') {
      if (url.pathname === '/tmdb/show/1') return { ratings: [{ source: 'imdb', value: 8.8, votes: 1000 }, { source: 'tmdb', value: 81, votes: 10 }] };
      return new Response('{}', { status: 429 });
    }
    if (url.host === 'api4.thetvdb.com') {
      if (url.pathname === '/v4/login') return { data: { token: 'tok' } };
      if (tvdbDown) throw new TypeError('fetch failed');
      const mm = /^\/v4\/series\/(\d+)\/episodes\/default\/(\w+)$/.exec(url.pathname)!;
      const ita = mm[2] === 'ita';
      const eps = [1, 2].flatMap((s) => [1, 2, 3].map((e) => ({
        // Same days as TMDB's episodes, except 1.1 (aired a day later): thumbnails come from TMDB by air date.
        seasonNumber: s, number: e, aired: s === 1 && e === 1 ? '2020-01-02' : `2020-0${s}-0${e}`, image: `/banners/e${s}${e}.jpg`, runtime: 23,
        name: ita && e === 3 ? null : `${ita ? 'Tvdb' : 'TvdbEn'} ${s}.${e}`, overview: ita && e === 3 ? null : `T ${s}.${e}`,
      })));
      return { data: { episodes: eps }, links: { next: null } };
    }
    if (url.host === 'kitsu.io') {
      const ids = (url.searchParams.get('filter[id]') ?? '').split(',');
      return { data: ids.map((id) => ({ id, attributes: { episodeCount: id === '100' ? 5 : 3, status: 'finished' } })) };
    }
    if ((m = /^\/find\/(tt\d+)$/.exec(p))) {
      const id = Number(m[1].slice(2));
      return { movie_results: id === 500 ? [{ id: 500 }] : [], tv_results: id > 0 && id < 10 ? [{ id }] : [] };
    }
    if ((m = /^\/tv\/3\/season\/(\d+)\/episode\/(\d+)\/external_ids$/.exec(p))) {
      // IMDb IDs of show 3's episodes (tt90000SE in IMDb's numbering, see indexImdbEpisodes below); 2.3 has none.
      const imdb: Record<string, string> = { '1.1': 'tt9000011', '1.2': 'tt9000012', '1.3': 'tt9000021', '2.1': 'tt9000031', '2.2': 'tt9000032' };
      return { imdb_id: imdb[`${m[1]}.${m[2]}`] ?? null };
    }
    if ((m = /^\/tv\/(\d+)\/season\/(\d+)$/.exec(p))) {
      const [show, s] = [Number(m[1]), Number(m[2])];
      return {
        episodes: [1, 2, 3].map((e) => ({
          episode_number: e,
          season_number: s,
          // Episode 3 has no Italian translation: English title and overview are used.
          name: it && e === 3 ? `Episodio ${e}` : `${it ? 'Ep' : 'En'} ${show}.${s}.${e}`,
          overview: it && e === 3 ? '' : `${it ? 'Trama' : 'Plot'} ${s}.${e}`,
          air_date: `2020-0${s}-0${e}`,
          still_path: `/s${s}${e}.jpg`,
          runtime: 24,
        })),
      };
    }
    if ((m = /^\/tv\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      return {
        id, name: `Serie ${id}`, original_name: `Serie ${id}`, original_language: 'ja', overview: 'Trama',
        poster_path: '/p.jpg', backdrop_path: '/b.jpg', first_air_date: '2020-01-01', last_air_date: '2020-02-03', status: 'Ended',
        episode_run_time: [], vote_average: 8.1, vote_count: 10, genres: [{ id: 16, name: 'Animazione' }],
        external_ids: { imdb_id: `tt000000${id}`, tvdb_id: id * 11 },
        aggregate_credits: { cast: [{ id: 9, name: 'Voce', profile_path: '/v.jpg', roles: [{ character: 'Eroe' }] }], crew: [] },
        content_ratings: { results: [{ iso_3166_1: 'IT', rating: 'T' }] },
        seasons: [0, 1, 2].map((s) => ({ season_number: s, episode_count: 3, poster_path: `/sp${s}.jpg` })),
      };
    }
    if ((m = /^\/movie\/(\d+)$/.exec(p))) {
      return {
        id: Number(m[1]), title: 'Film', original_title: 'Film', original_language: 'en', overview: 'Trama del film', runtime: 100,
        release_date: '2001-02-03', status: 'Released', external_ids: { imdb_id: 'tt0000500' },
        credits: { cast: [], crew: [{ id: 7, name: 'Regista', job: 'Director', department: 'Directing' }] },
        videos: { results: [{ key: 'yt1', name: 'Trailer', site: 'YouTube', type: 'Trailer', iso_639_1: 'it' }] },
        release_dates: { results: [{ iso_3166_1: 'IT', release_dates: [{ certification: 'VM14', type: 3 }] }] },
      };
    }
    throw new Error(`unexpected ${p}`);
  });
}

test('anime mapping: whole-show entry vs one entry per season', () => {
  assert.equal(showMapping(1).kind, 'absolute');
  assert.equal(showMapping(2).kind, 'seasons');
  assert.equal(showMapping(3).kind, 'none');
});

test('meta: series episodes, Kitsu IDs for anime, English fallback, requested ID kept', async () => {
  cacheDelete('fullmeta:');
  const f = fakeTmdb();
  try {
    const one = (await getMeta('series', 'tt0000001', ctx))!;
    assert.equal(one.id, 'tt0000001');
    assert.equal(one.name, 'Serie 1');
    const ids = one.videos!.map((v) => v.id);
    // Specials keep their ordinary ID; regular episodes are numbered across seasons, up to the entry's 5 episodes.
    assert.deepEqual(ids, ['tt0000001:0:1', 'tt0000001:0:2', 'tt0000001:0:3', 'kitsu:100:1', 'kitsu:100:2', 'kitsu:100:3', 'kitsu:100:4', 'kitsu:100:5', 'tt0000001:2:3']);
    const s2e1 = one.videos!.find((v) => v.season === 2 && v.episode === 1)!;
    assert.equal(s2e1.title, '4. Ep 1.2.1');
    const s1e3 = one.videos!.find((v) => v.season === 1 && v.episode === 3)!;
    assert.equal(s1e3.title, '3. En 1.1.3');
    assert.equal(s1e3.overview, 'Plot 1.3');
    assert.equal(s1e3.released, '2020-01-03T00:00:00.000Z');
    assert.equal(one.runtime, '24 min');
    assert.deepEqual(one.app_extras!.cast, [{ name: 'Voce', character: 'Eroe', photo: 'https://image.tmdb.org/t/p/w185/v.jpg', tmdbId: 9 }]);
    assert.equal(one.app_extras!.certification, 'T');
    assert.equal(one.app_extras!.seasonPosters!['2'], 'https://image.tmdb.org/t/p/w500/sp2.jpg');

    const two = (await getMeta('series', 'tt0000002', ctx))!;
    assert.deepEqual(two.videos!.filter((v) => v.season > 0).map((v) => v.id), ['kitsu:200:1', 'kitsu:200:2', 'kitsu:200:3', 'kitsu:201:1', 'kitsu:201:2', 'kitsu:202:1']);
    assert.equal(two.videos!.find((v) => v.id === 'kitsu:201:1')!.title, 'Ep 2.2.1');

    // A Kitsu ID from a client's history opens the same show, under the ID it asked for.
    const byKitsu = (await getMeta('series', 'kitsu:202', ctx))!;
    assert.equal(byKitsu.id, 'kitsu:202');
    assert.equal(byKitsu.videos!.length, two.videos!.length);

    // MAL and AniList IDs of an entry open its show too.
    assert.equal((await getMeta('series', 'mal:2000', ctx))!.videos!.length, two.videos!.length);
    assert.equal((await getMeta('series', 'anilist:3000', ctx))!.id, 'anilist:3000');

    // Not an anime: ordinary IDs.
    const three = (await getMeta('series', 'tmdb:3', ctx))!;
    assert.ok(three.videos!.every((v) => v.id.startsWith('tt0000003:')));
    // Seasons shown as on TMDB, IDs in IMDb's numbering (what stream addons expect, from each episode's IMDb ID);
    // specials unchanged, 2.3 has no IMDb ID on TMDB and keeps its own.
    assert.deepEqual(three.videos!.map((v) => `${v.season}.${v.episode}=${v.id.slice(10)}`), [
      '0.1=0:1', '0.2=0:2', '0.3=0:3', '1.1=1:1', '1.2=1:2', '1.3=2:1', '2.1=3:1', '2.2=3:2', '2.3=2:3',
    ]);

    // Unknown: undefined (the client asks its next addon).
    assert.equal(await getMeta('series', 'tt0000099', ctx), undefined);
    assert.equal(await getMeta('series', 'kitsu:999', ctx), undefined);
    assert.equal(await getMeta('channel', 'tt0000001', ctx), undefined);
  } finally {
    f.restore();
  }
});

test('meta: episodes from TVDB when chosen (Kitsu offsets in TVDB numbering), TMDB when TVDB fails; anime type, anidb', async () => {
  cacheDelete('fullmeta:');
  cacheDelete('tvdb:');
  const f = fakeTmdb();
  setKey('tvdb', 'tvdb-key');
  try {
    const tv = { ...ctx, episodes: 'tvdb' as const };
    const two = (await getMeta('series', 'tt0000002', tv))!;
    assert.deepEqual(two.videos!.map((v) => v.id), ['kitsu:200:1', 'kitsu:200:2', 'kitsu:200:3', 'kitsu:201:1', 'kitsu:202:1', 'kitsu:202:2']);
    const e = two.videos!.find((v) => v.season === 2 && v.episode === 3)!;
    assert.equal(e.title, 'TvdbEn 2.3');
    // No TVDB images (not covered by its terms): TMDB's still of the episode aired that day; 1.1 matches none.
    assert.equal(e.thumbnail, 'https://image.tmdb.org/t/p/w500/s23.jpg');
    assert.equal(two.videos![0].thumbnail, undefined);
    assert.equal(two.videos![0].title, 'Tvdb 1.1');

    // TVDB down: TMDB episodes (and TMDB numbering).
    cacheDelete('fullmeta:');
    cacheDelete('tvdb:');
    tvdbDown = true;
    const fallback = (await getMeta('series', 'tt0000002', tv))!;
    assert.equal(fallback.videos!.find((v) => v.id === 'kitsu:202:1')!.episode, 3);

    // "anime" type and anidb: IDs.
    const anime = (await getMeta('anime', 'anidb:4000', ctx))!;
    assert.equal(anime.type, 'anime');
    assert.equal(anime.name, 'Serie 1');
    assert.equal((await getMeta('anime', 'tt0000500', ctx))!.name, 'Film');
  } finally {
    tvdbDown = false;
    setKey('tvdb', '');
    f.restore();
  }
});

test('meta: IMDb rating from MDBList when there is a key, TMDB rating otherwise or when MDBList fails', async () => {
  cacheDelete('fullmeta:');
  cacheDelete('rating:');
  const f = fakeTmdb();
  try {
    assert.equal((await getMeta('series', 'tmdb:1', ctx))!.imdbRating, '8.1');
    cacheDelete('fullmeta:');
    setKey('mdblist', 'test-key');
    const one = (await getMeta('series', 'tmdb:1', ctx))!;
    assert.equal(one.imdbRating, '8.8');
    assert.deepEqual(one.links![0], { name: '8.8', category: 'imdb', url: 'https://imdb.com/title/tt0000001' });
    // Quota used up (429): TMDB's rating, no retries.
    const before = f.calls.length;
    assert.equal((await getMeta('series', 'tmdb:2', ctx))!.imdbRating, '8.1');
    assert.equal(f.calls.slice(before).filter((c) => c.startsWith('/tmdb/')).length, 1);
  } finally {
    setKey('mdblist', '');
    f.restore();
  }
});

test('meta: movie details, served over HTTP and declared in the manifest', async () => {
  cacheDelete('fullmeta:');
  const f = fakeTmdb();
  try {
    saveProfile('metatest', { name: 'M', language: 'it-IT', region: 'IT', catalogs: [] }, 'tok_meta_test_1234567890');
    const app = buildServer();
    const manifest = (await app.inject({ url: '/tok_meta_test_1234567890/manifest.json' })).json();
    assert.deepEqual(manifest.resources[1], { name: 'meta', types: ['movie', 'series', 'anime'], idPrefixes: ['tt', 'tmdb:', 'kitsu:', 'mal:', 'anilist:', 'anidb:'] });

    const res = await app.inject({ url: '/tok_meta_test_1234567890/meta/movie/tt0000500.json' });
    assert.equal(res.statusCode, 200);
    const m = res.json().meta;
    assert.equal(m.name, 'Film');
    assert.deepEqual(m.director, ['Regista']);
    assert.equal(m.app_extras.certification, 'VM14');
    assert.deepEqual(m.trailerStreams, [{ ytId: 'yt1', title: 'Trailer' }]);
    assert.equal(m.behaviorHints.defaultVideoId, 'tt0000500');

    // Encoded ID (clients escape the colon).
    assert.equal((await app.inject({ url: '/tok_meta_test_1234567890/meta/series/kitsu%3A100.json' })).json().meta.id, 'kitsu:100');
    assert.equal((await app.inject({ url: '/tok_meta_test_1234567890/meta/movie/tt0000404.json' })).statusCode, 404);
    assert.equal((await app.inject({ url: '/wrong_token_123456789012/meta/movie/tt0000500.json' })).statusCode, 404);

    // Switched off in the profile: not declared, not served.
    saveProfile('metatest', { name: 'M', language: 'it-IT', region: 'IT', catalogs: [], meta: false }, 'tok_meta_test_1234567890');
    assert.deepEqual((await app.inject({ url: '/tok_meta_test_1234567890/manifest.json' })).json().resources, ['catalog']);
    assert.equal((await app.inject({ url: '/tok_meta_test_1234567890/meta/movie/tt0000500.json' })).statusCode, 404);
  } finally {
    f.restore();
  }
});
