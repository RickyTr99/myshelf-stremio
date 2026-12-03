import { stubFetch } from './helpers.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getCatalog } from '../src/addon/catalog.ts';
import { loadProfile, saveProfile } from '../src/profile/store.ts';
import { ProfileError, validateProfile } from '../src/profile/validate.ts';
import type { Profile, SourceDef } from '../src/types.ts';

const withList = (items: unknown): Profile => ({
  name: 'L', language: 'en-US', region: 'US',
  catalogs: [{ id: 'picks', type: 'movie', name: 'Picks', source: { kind: 'list', items } as SourceDef }],
});

test('list source: IDs checked, repeats dropped (first kept), at most 500', () => {
  const p = validateProfile(withList(['tt0111161', 'tmdb:603', 'tt0111161']));
  assert.deepEqual(p.catalogs[0]!.source, { kind: 'list', items: ['tt0111161', 'tmdb:603'] });
  for (const bad of [[], 'tt1', ['603'], ['tmdb:x'], ['tt12', 5], ['imdb:tt1']]) {
    assert.throws(() => validateProfile(withList(bad)), ProfileError);
  }
  assert.throws(() => validateProfile(withList(Array.from({ length: 501 }, (_, i) => `tt${i}`))), /at most 500/);
  assert.doesNotThrow(() => validateProfile(withList(Array.from({ length: 501 }, (_, i) => `tt${i % 500}`))));
});

test('list source: titles in the given order, tt and tmdb: both enriched', async () => {
  const f = stubFetch((url) => {
    const p = url.pathname.replace('/3', '');
    let m: RegExpExecArray | null;
    if ((m = /^\/find\/tt(\d+)$/.exec(p))) return { movie_results: [{ id: Number(m[1]) }], tv_results: [] };
    if ((m = /^\/movie\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      return { id, title: `Movie ${id}`, poster_path: `/p${id}.jpg`, release_date: '2001-01-01', external_ids: { imdb_id: `tt${id}` } };
    }
    throw new Error(`unexpected ${p}`);
  });
  try {
    const lp = loadProfile(saveProfile('list1', validateProfile(withList(['tt30', 'tmdb:10', 'tt20']))).token)!;
    const metas = (await getCatalog(lp, 'movie', 'picks', {}))!;
    assert.deepEqual(metas.map((m) => [m.id, m.name]), [['tt30', 'Movie 30'], ['tt10', 'Movie 10'], ['tt20', 'Movie 20']]);
    assert.ok(!f.calls.some((c) => c.includes('/discover')));
  } finally {
    f.restore();
  }
});

test('trakt source: filters checked and sent as query parameters', async () => {
  const { setKey } = await import('../src/secrets.ts');
  const { listTrakt } = await import('../src/sources/trakt.ts');
  const trakt = (params: unknown): Profile => ({
    name: 'T', language: 'en-US', region: 'US',
    catalogs: [{ id: 'trakt_most_watched_movies', type: 'movie', name: 'W', source: { kind: 'trakt', path: '/movies/watched/weekly', params } as SourceDef }],
  });
  assert.doesNotThrow(() => validateProfile(trakt({ genres: 'horror,thriller', years: '2015-2026' })));
  for (const bad of [[], 'horror', { genres: ['horror'] }]) assert.throws(() => validateProfile(trakt(bad)), ProfileError);

  setKey('trakt', 'test-client');
  const f = stubFetch(() => [{ movie: { ids: { tmdb: 1 } } }]);
  try {
    const refs = await listTrakt({ path: '/movies/watched/weekly', params: { genres: 'horror', ratings: '70-100', languages: '' } }, 'movie', { language: 'en-US', region: 'US' } as never);
    assert.equal(refs.length, 1);
    const url = new URL(f.calls[0]!, 'https://api.trakt.tv');
    assert.equal(url.searchParams.get('genres'), 'horror');
    assert.equal(url.searchParams.get('ratings'), '70-100');
    assert.equal(url.searchParams.has('languages'), false);
  } finally {
    f.restore();
    setKey('trakt', '');
  }
});
