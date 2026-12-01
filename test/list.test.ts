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
