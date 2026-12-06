// Predefined catalogs, resolved from their ID: <family>_<key>[_<variant>]_<movies|series>.
//
//   genre_<g>[_latest|_toprated]_*          e.g. genre_scifi_toprated_movies
//   studio_<s>[_latest|_toprated]_*         e.g. studio_marvel_movies, studio_hbo_series
//   franchise_<f>_*                         e.g. franchise_mcu_movies, franchise_batman_movies
//   network_<n>[_latest|_toprated]_series   e.g. network_pbs_series
//   service_<svc>[_latest|_toprated|_originals|_top50]_*   e.g. service_netflix_latest_movies
//   chart_<svc>_*                           top 10 of a streaming service, e.g. chart_netflix_movies
//   tmdb_<popular|trending|now_playing|upcoming|airing_today|on_the_air|top_rated|new_digital|all>_*
//   trakt_<most_watched|most_played|trending|popular|anticipated>_*
//   mdblist_<listId>_*     anime_airing_series     foryou_* (from the viewer's watch history)
import { t } from '../i18n/index.ts';
import type { Kind, SourceDef, TmdbParams } from '../types.ts';
import { SERVICES } from './services.ts';

export interface Builtin {
  type: Kind;
  name: string;
  source: SourceDef;
}

type PerType = { movie?: TmdbParams; series?: TmdbParams };

// TMDB keyword IDs used to narrow the broad TV genres ("Sci-Fi & Fantasy", "War & Politics").
const KW_SCIFI = '281358|9882|9951|4565|4379|14544|389723|252937|4458|12190|2964'; // science fiction, space, alien, dystopia, time travel, robot, AI, spaceship, post-apocalyptic, cyberpunk, future
const KW_SCIFI_CORE = '281358|9882|9951|252937|14544|389723|12190|4565|4458';
const KW_WAR = '273967|1956|162365|13065|6092|2957|2504|14643'; // war, WWII, military, soldier, army, Vietnam war, WWI, battle
const KW_PERIOD = '15126|15060|192772|12995'; // historical, period drama, historical drama, historical fiction
// Concert films, making-ofs, reunions: tagged as documentaries, they crowd the popular and top-rated rows.
const KW_NOT_DOCS = '156205|50244|9817|6029|9824|11634'; // concert film, making of, behind the scenes, concert, reunion, live performance

/**
 * Genre rows leave out what has its own row: animation (and anime), documentaries and, for "adult" genres, family
 * and kids titles. Otherwise TMDB's multi-genre tagging puts Despicable Me in sci-fi and Gundam in war.
 */
const NO_ANIM: PerType = { movie: { without_genres: '16,99' }, series: { without_genres: '16,10762,99' } };
const NO_KIDS: PerType = { movie: { without_genres: '16,10751,99' }, series: { without_genres: '16,10762,10751,99' } };
const no = (base: PerType, extra: PerType): PerType => ({
  ...(extra.movie ? { movie: { ...base.movie, ...extra.movie } } : {}),
  ...(extra.series ? { series: { ...base.series, ...extra.series } } : {}),
});

/** Genre slug → discover filters per type (TMDB genre/keyword IDs). */
const GENRES: Record<string, PerType> = {
  action: no(NO_KIDS, { movie: { with_genres: '28' }, series: { with_genres: '10759' } }),
  adventure: no(NO_ANIM, { movie: { with_genres: '12' }, series: { with_genres: '10759' } }),
  animation: { movie: { with_genres: '16' }, series: { with_genres: '16' } },
  comedy: no(NO_ANIM, { movie: { with_genres: '35' }, series: { with_genres: '35' } }),
  crime: no(NO_KIDS, { movie: { with_genres: '80' }, series: { with_genres: '80' } }),
  documentary: {
    movie: { with_genres: '99', without_genres: '10402', without_keywords: KW_NOT_DOCS },
    series: { with_genres: '99', without_genres: '16,10762,10763,10764,10767', without_keywords: KW_NOT_DOCS },
  },
  drama: no(NO_KIDS, { movie: { with_genres: '18' }, series: { with_genres: '18' } }),
  family: { movie: { with_genres: '10751' }, series: { with_genres: '10751' } },
  fantasy: no(NO_ANIM, {
    movie: { with_genres: '14' },
    series: { with_genres: '10765', without_keywords: KW_SCIFI_CORE },
  }),
  history: no(NO_KIDS, {
    movie: { with_genres: '36' },
    series: { with_keywords: KW_PERIOD, without_genres: '16,10762,10751,99,35,10765' },
  }),
  horror: no(NO_KIDS, { movie: { with_genres: '27' }, series: { with_keywords: '315058' } }),
  mystery: no(NO_KIDS, { movie: { with_genres: '9648' }, series: { with_genres: '9648' } }),
  romance: no(NO_KIDS, { movie: { with_genres: '10749' }, series: { with_keywords: '9840' } }),
  scifi: no(NO_KIDS, { movie: { with_genres: '878' }, series: { with_genres: '10765', with_keywords: KW_SCIFI } }),
  thriller: no(NO_KIDS, { movie: { with_genres: '53' }, series: { with_keywords: '316362' } }),
  war: no(NO_KIDS, {
    movie: { with_genres: '10752' },
    series: { with_genres: '10768', with_keywords: KW_WAR, without_genres: '16,10762,10751,99,35' },
  }),
  westerns: no(NO_ANIM, { movie: { with_genres: '37' }, series: { with_genres: '37' } }),
  musicals: no(NO_ANIM, { movie: { with_genres: '10402' } }),
  music: no(NO_ANIM, { movie: { with_genres: '10402' } }),
  sports: no(NO_ANIM, { movie: { with_keywords: '6075' }, series: { with_keywords: '6075' } }),
  anime: { movie: { with_genres: '16', with_keywords: '210024' }, series: { with_genres: '16', with_keywords: '210024' } },
  spy: no(NO_KIDS, { movie: { with_keywords: '470' }, series: { with_keywords: '470' } }),
  romantic_comedy: no(NO_ANIM, { movie: { with_genres: '10749,35' }, series: { with_genres: '35', with_keywords: '9840' } }),
  bollywood: { movie: { with_original_language: 'hi' }, series: { with_original_language: 'hi' } },
  kids: { series: { with_genres: '10762' } },
  reality: { series: { with_genres: '10764' } },
};

interface Studio {
  label: string;
  /** i18n key with {x} = label of `of` (e.g. "Marvel Animation"). */
  labelKey?: string;
  of?: string;
  movie?: TmdbParams;
  series?: TmdbParams;
}

interface Franchise {
  labelKey: string;
  movie?: TmdbParams;
  series?: TmdbParams;
  /** Union of TMDB collections (movies only). */
  collections?: number[];
}

const FRANCHISES: Record<string, Franchise> = {
  mcu: { labelKey: 'mcu', movie: { with_keywords: '180547', sort_by: 'primary_release_date.asc' } },
  dceu: { labelKey: 'dceu', movie: { with_keywords: '229266', sort_by: 'primary_release_date.asc' } },
  dcu: { labelKey: 'dcu', movie: { with_keywords: '312528' }, series: { with_keywords: '312528' } },
  spiderman: { labelKey: 'spiderman', collections: [556, 125574, 531241, 573436] },
  xmen: { labelKey: 'xmen', collections: [748] },
  avengers: { labelKey: 'avengers', collections: [86311] },
  batman: { labelKey: 'batman', collections: [120794, 263, 948485] },
  superman: { labelKey: 'superman', collections: [8537] },
};

const STUDIOS: Record<string, Studio> = {
  marvel: { label: 'Marvel', movie: { with_companies: '420' }, series: { with_companies: '420|38679' } },
  marvel_animation: {
    label: 'Marvel', labelKey: 'builtin.animation_of',
    movie: { with_companies: '420|7505|13252', with_genres: '16' }, series: { with_companies: '420|7505|13252|38679', with_genres: '16' },
  },
  marvel_legacy: { label: 'Marvel', labelKey: 'builtin.legacy_of', movie: { with_companies: '7505', without_companies: '420' } },
  dc: { label: 'DC', movie: { with_companies: '429|9993|184898' }, series: { with_companies: '429|9993|184898' } },
  dc_animation: {
    label: 'DC', labelKey: 'builtin.animation_of',
    movie: { with_companies: '429|9993|184898', with_genres: '16' }, series: { with_companies: '429|9993|184898', with_genres: '16' },
  },
  a24: { label: 'A24', movie: { with_companies: '41077' }, series: { with_companies: '41077' } },
  pixar: { label: 'Pixar', movie: { with_companies: '3' }, series: { with_companies: '3' } },
  disney_animated: { label: 'Disney Animation', movie: { with_companies: '6125' }, series: { with_companies: '3475' } },
  ghibli: { label: 'Studio Ghibli', movie: { with_companies: '10342' }, series: { with_companies: '10342' } },
  lucasfilm: { label: 'Lucasfilm', movie: { with_companies: '1' }, series: { with_companies: '1' } },
  warner: { label: 'Warner Bros.', movie: { with_companies: '174' }, series: { with_companies: '1957' } },
  blumhouse: { label: 'Blumhouse', movie: { with_companies: '3172' }, series: { with_companies: '68884' } },
  universal: { label: 'Universal', movie: { with_companies: '33' }, series: { with_companies: '26727' } },
  sony: { label: 'Sony Pictures', movie: { with_companies: '34|5' }, series: { with_companies: '11073' } },
  paramount: { label: 'Paramount', movie: { with_companies: '4' }, series: { with_companies: '9223' } },
  '20th_century': { label: '20th Century', movie: { with_companies: '25|127928' }, series: { with_companies: '21659' } },
  lionsgate: { label: 'Lionsgate', movie: { with_companies: '1632' }, series: { with_companies: '28523' } },
  new_line: { label: 'New Line Cinema', movie: { with_companies: '12' } },
  canalplus: { label: 'Canal+', movie: { with_companies: '104' }, series: { with_companies: '104' } },
  dreamworks: { label: 'DreamWorks', movie: { with_companies: '521|7' }, series: { with_companies: '42141' } },
  illumination: { label: 'Illumination', movie: { with_companies: '6704' } },
  legendary: { label: 'Legendary', movie: { with_companies: '923' }, series: { with_companies: '54629' } },
  // HBO films and the HBO network
  hbo: { label: 'HBO', movie: { with_companies: '3268' }, series: { with_networks: '49' } },
};

const NETWORKS: Record<string, { label: string; id: number }> = {
  natgeo: { label: 'National Geographic', id: 43 },
  discovery: { label: 'Discovery', id: 64 },
  history: { label: 'History', id: 65 },
  pbs: { label: 'PBS', id: 14 },
  hbo: { label: 'HBO', id: 49 },
  bbc: { label: 'BBC One', id: 4 },
};

type Variant = 'base' | 'latest' | 'toprated' | 'originals' | 'top50';

function variantParams(type: Kind, v: Variant): TmdbParams {
  const date = type === 'movie' ? 'primary_release_date' : 'first_air_date';
  if (v === 'latest') return { sort_by: `${date}.desc`, [`${date}.lte`]: '$today', 'vote_count.gte': type === 'movie' ? 10 : 5 };
  if (v === 'toprated') return { sort_by: 'vote_average.desc', 'vote_count.gte': type === 'movie' ? 500 : 200 };
  return { sort_by: 'popularity.desc', 'vote_count.gte': type === 'movie' ? 30 : 10 };
}

const discover = (type: Kind, params: TmdbParams, maxItems?: number): SourceDef => ({
  kind: 'tmdb',
  path: type === 'movie' ? '/discover/movie' : '/discover/tv',
  params,
  ...(maxItems ? { maxItems } : {}),
});

/** Split "<key>[_latest|_toprated|_originals]" where <key> must exist in `table`. */
function splitVariant<T>(rest: string, table: Record<string, T>): { key: string; variant: Variant } | undefined {
  if (table[rest]) return { key: rest, variant: 'base' };
  const m = /^(.+)_(latest|toprated|originals|top50)$/.exec(rest);
  if (m && table[m[1]]) return { key: m[1], variant: m[2] as Variant };
  return undefined;
}

const named = (lang: string, v: Variant, label: string) => t(lang, `variant.${v}`, label);

/** TMDB company or network whose logo represents a predefined catalog (used for collection covers). */
export interface Brand { kind: 'company' | 'network'; id: number }

/** Brand of a custom /discover source: its first network, or else its first company. */
export function sourceBrand(source: SourceDef | undefined): Brand | undefined {
  if (source?.kind !== 'tmdb' || !source.params) return undefined;
  const first = (v: unknown) => Number(String(v).split(/[|,]/)[0]);
  if (source.params.with_networks) return { kind: 'network', id: first(source.params.with_networks) };
  if (source.params.with_companies) return { kind: 'company', id: first(source.params.with_companies) };
  return undefined;
}

export function catalogBrand(id: string): Brand | undefined {
  const tv = id.endsWith('_series');
  const stem = id.replace(/_(movies|series)$/, '');
  let x: RegExpExecArray | null;
  if ((x = /^studio_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], STUDIOS);
    const st = s && STUDIOS[s.key];
    const p = st && (tv ? st.series ?? st.movie : st.movie ?? st.series);
    if (p?.with_networks) return { kind: 'network', id: Number(String(p.with_networks).split('|')[0]) };
    if (p?.with_companies) return { kind: 'company', id: Number(String(p.with_companies).split('|')[0]) };
    return undefined;
  }
  if ((x = /^network_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], NETWORKS);
    return s && { kind: 'network', id: NETWORKS[s.key].id };
  }
  if ((x = /^(?:service|chart)_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], SERVICES);
    const n = s && (SERVICES[s.key].network ?? SERVICES[s.key].logo);
    return n ? { kind: 'network', id: n } : undefined;
  }
  return undefined;
}

export function resolveBuiltin(id: string, language: string): Builtin | undefined {
  const m = /^(.+)_(movies|series)$/.exec(id);
  if (!m) return undefined;
  const type: Kind = m[2] === 'movies' ? 'movie' : 'series';
  const tv = type === 'series';
  const stem = m[1];
  const B = (name: string, source: SourceDef): Builtin => ({ type, name, source });
  const b = (key: string) => t(language, `builtin.${key}`);
  let x0: RegExpExecArray | null;

  // TMDB lists
  switch (stem) {
    case 'tmdb_popular': return B(b('popular'), { kind: 'tmdb', path: tv ? '/tv/popular' : '/movie/popular' });
    case 'tmdb_trending': return B(b('trending'), { kind: 'tmdb', path: tv ? '/trending/tv/week' : '/trending/movie/week' });
    case 'tmdb_now_playing': return tv ? undefined : B(b('now_playing'), { kind: 'tmdb', path: '/movie/now_playing' });
    case 'tmdb_upcoming': return B(b('upcoming'), tv
      ? discover(type, { sort_by: 'popularity.desc', 'first_air_date.gte': '$today+1d' })
      : { kind: 'tmdb', path: '/movie/upcoming' });
    case 'tmdb_airing_today': return tv ? B(b('airing_today'), { kind: 'tmdb', path: '/tv/airing_today' }) : undefined;
    case 'tmdb_on_the_air': return tv ? B(b('on_the_air'), { kind: 'tmdb', path: '/tv/on_the_air' }) : undefined;
    case 'tmdb_top_rated': return B(b('top_rated'), { kind: 'tmdb', path: tv ? '/tv/top_rated' : '/movie/top_rated' });
    case 'tmdb_new_digital': return tv ? undefined : B(b('new_digital'), discover(type, {
      sort_by: 'primary_release_date.desc', with_release_type: '4', region: '$region',
      'release_date.lte': '$today', 'vote_count.gte': 10,
    }));
    case 'tmdb_all': return B(b('all'), discover(type, { sort_by: 'popularity.desc' }));
    case 'anime_airing': return tv ? B(b('anime_airing'), { kind: 'anime_airing', days: 7 }) : undefined;
    case 'foryou': return B(b('foryou'), { kind: 'foryou' });
  }
  if ((x0 = /^foryou_because_([1-3])$/.exec(stem))) {
    const n = Number(x0[1]);
    return B(t(language, 'builtin.because', String(n)), { kind: 'foryou', because: n });
  }

  let x: RegExpExecArray | null;

  // Trakt
  if ((x = /^trakt_(most_watched|most_played|trending|popular|anticipated)$/.exec(stem))) {
    const kind = tv ? 'shows' : 'movies';
    const path = { most_watched: 'watched/weekly', most_played: 'played/weekly', trending: 'trending', popular: 'popular', anticipated: 'anticipated' }[x[1]]!;
    return B(b(x[1]), { kind: 'trakt', path: `/${kind}/${path}` });
  }

  // MDBList
  if ((x = /^mdblist_(\d+)$/.exec(stem))) return B(`${b('list')} ${x[1]}`, { kind: 'mdblist', listId: Number(x[1]) });

  // Genres
  if ((x = /^genre_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], GENRES);
    const g = s && GENRES[s.key][type];
    if (!s || !g || s.variant === 'originals' || s.variant === 'top50') return undefined;
    // Popular genre rows need more votes than other families: TMDB popularity alone surfaces obscure titles.
    const floor: TmdbParams = s.variant === 'base' ? { 'vote_count.gte': type === 'movie' ? 200 : 50 } : {};
    return B(named(language, s.variant, t(language, `genre.${s.key}`)), discover(type, { ...variantParams(type, s.variant), ...floor, ...g }));
  }

  // Studios
  if ((x = /^studio_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], STUDIOS);
    if (!s || s.variant === 'originals' || s.variant === 'top50') return undefined;
    const st = STUDIOS[s.key];
    const p = st[type];
    if (!p) return undefined;
    const label = st.labelKey ? t(language, st.labelKey, st.label) : st.label;
    return B(named(language, s.variant, label), discover(type, { ...variantParams(type, s.variant), ...p }));
  }

  // Franchises
  if ((x = /^franchise_(.+)$/.exec(stem))) {
    const f = FRANCHISES[x[1]];
    if (!f) return undefined;
    if (f.collections) return tv ? undefined : B(b(f.labelKey), { kind: 'tmdb_collections', ids: f.collections });
    const p = f[type];
    return p ? B(b(f.labelKey), discover(type, p)) : undefined;
  }

  // TV networks
  if ((x = /^network_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], NETWORKS);
    if (!s || !tv || s.variant === 'originals' || s.variant === 'top50') return undefined;
    const n = NETWORKS[s.key];
    return B(named(language, s.variant, n.label), discover(type, { ...variantParams(type, s.variant), with_networks: String(n.id) }));
  }

  // Top 10 of a streaming service
  if ((x = /^chart_(.+)$/.exec(stem)) && SERVICES[x[1]]) {
    return B(t(language, 'variant.top10', SERVICES[x[1]].label), { kind: 'chart', service: x[1] });
  }

  // Streaming services
  if ((x = /^service_(.+)$/.exec(stem))) {
    const s = splitVariant(x[1], SERVICES);
    if (!s) return undefined;
    return streaming(type, s.key, s.variant, language);
  }
  return undefined;
}

function streaming(type: Kind, key: string, variant: Variant, language: string): Builtin | undefined {
  const svc = SERVICES[key];
  if (variant === 'originals') {
    if (type !== 'series' || !svc.network) return undefined;
    return { type, name: named(language, variant, svc.label), source: discover(type, { ...variantParams(type, 'base'), with_networks: String(svc.network) }) };
  }
  const params: TmdbParams = {
    ...variantParams(type, variant === 'top50' ? 'base' : variant),
    with_watch_providers: String(svc.provider),
    watch_region: svc.region ?? '$region',
    with_watch_monetization_types: 'flatrate',
  };
  return { type, name: named(language, variant, svc.label), source: discover(type, params, variant === 'top50' ? 50 : undefined) };
}

export type Family = 'foryou' | 'tmdb' | 'trakt' | 'anime' | 'genre' | 'studio' | 'franchise' | 'network' | 'service' | 'chart';

export interface BuiltinEntry { id: string; type: Kind; name: string; family: Family; kind: SourceDef['kind'] }

const TMDB_LISTS = ['popular', 'trending', 'now_playing', 'upcoming', 'airing_today', 'on_the_air', 'top_rated', 'new_digital', 'all'];
const TRAKT_LISTS = ['most_watched', 'most_played', 'trending', 'popular', 'anticipated'];
const VARIANTS = ['', '_latest', '_toprated'];

/** Every predefined catalog (MDBList lists aside, they take any list ID), with its name in `language`. */
export function listBuiltins(language: string): BuiltinEntry[] {
  const stems: [Family, string][] = [
    ['foryou', 'foryou'],
    ...[1, 2, 3].map((n): [Family, string] => ['foryou', `foryou_because_${n}`]),
    ...TMDB_LISTS.map((l): [Family, string] => ['tmdb', `tmdb_${l}`]),
    ['anime', 'anime_airing'],
    ...TRAKT_LISTS.map((l): [Family, string] => ['trakt', `trakt_${l}`]),
    ...Object.keys(GENRES).flatMap((g) => VARIANTS.map((v): [Family, string] => ['genre', `genre_${g}${v}`])),
    ...Object.keys(STUDIOS).flatMap((s) => VARIANTS.map((v): [Family, string] => ['studio', `studio_${s}${v}`])),
    ...Object.keys(FRANCHISES).map((f): [Family, string] => ['franchise', `franchise_${f}`]),
    ...Object.keys(NETWORKS).flatMap((n) => VARIANTS.map((v): [Family, string] => ['network', `network_${n}${v}`])),
    ...Object.keys(SERVICES).flatMap((s) =>
      ['', '_latest', '_toprated', '_originals', '_top50'].map((v): [Family, string] => ['service', `service_${s}${v}`]),
    ),
    ...Object.keys(SERVICES).map((s): [Family, string] => ['chart', `chart_${s}`]),
  ];
  const out: BuiltinEntry[] = [];
  for (const [family, stem] of stems) {
    for (const suffix of ['movies', 'series'] as const) {
      const id = `${stem}_${suffix}`;
      const b = resolveBuiltin(id, language);
      if (b) out.push({ id, type: b.type, name: b.name, family, kind: b.source.kind });
    }
  }
  return out;
}
