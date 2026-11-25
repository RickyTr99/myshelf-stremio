// Details: the page a client gets for a title (meta resource), found by name or by ID. Shows what Nuvio will show,
// plus every episode's ID, so a missing stream can be traced to the ID the stream addons receive.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, Loader2, Play, Search, Star, X } from 'lucide-react';
import { ApiError, api, type FindResult, type FullMeta, type Kind, type MetaVideo } from '../api';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { CARD, CHIP, INPUT, copyToClipboard, pointerFine } from '../ui';
import { Segmented } from '../components/RowEditor';

const ID_RE = /^(tt\d+|(tmdb|kitsu|mal|anilist|anidb):\d+)$/i;

function IdChip({ id }: { id: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const anime = id.startsWith('kitsu:');
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyToClipboard(id)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        }
      }}
      title={t('common.copy')}
      className={`inline-flex items-center gap-1 h-6 px-2 rounded-md font-mono text-[11px] whitespace-nowrap transition-colors ${
        anime ? 'bg-accent-100 text-accent-700 dark:bg-accent-400/20 dark:text-accent-300' : 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300'
      } hover:brightness-95`}
    >
      {copied ? <Check size={11} /> : <Copy size={11} className="opacity-60" />}
      {id}
    </button>
  );
}

function Hero({ meta }: { meta: FullMeta }) {
  const { t } = useI18n();
  const facts = [meta.releaseInfo, meta.runtime, meta.app_extras?.certification, meta.country].filter(Boolean);
  const trailer = meta.trailers?.[0];
  return (
    <section className="relative overflow-hidden rounded-2xl bg-gray-900 text-white min-h-[320px] flex">
      {meta.background && <img src={meta.background} alt="" className="absolute inset-0 w-full h-full object-cover opacity-70" />}
      <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/60 to-black/10" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
      <div className="relative flex gap-5 p-5 sm:p-7 items-end w-full">
        {meta.poster && <img src={meta.poster} alt="" className="hidden sm:block w-36 lg:w-44 aspect-[2/3] object-cover rounded-xl shadow-2xl shrink-0" />}
        <div className="min-w-0 flex flex-col gap-3 max-w-2xl">
          {meta.logo ? (
            <img src={meta.logo} alt={meta.name} className="max-h-20 sm:max-h-24 max-w-[80%] object-contain object-left drop-shadow-lg" />
          ) : (
            <h1 className="text-3xl sm:text-4xl font-extrabold leading-tight drop-shadow">{meta.name}</h1>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/85">
            {meta.imdbRating && (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                <Star size={14} fill="currentColor" /> {meta.imdbRating}
              </span>
            )}
            {facts.map((f) => <span key={f}>{f}</span>)}
          </div>
          {meta.genres && meta.genres.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {meta.genres.map((g) => <span key={g} className={`${CHIP} bg-white/15 text-white`}>{g}</span>)}
            </div>
          )}
          {meta.description && <p className="text-sm leading-relaxed text-white/85 line-clamp-4">{meta.description}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {trailer && (
              <a
                href={`https://www.youtube.com/watch?v=${trailer.ytId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-white text-gray-900 text-sm font-semibold hover:bg-white/90"
              >
                <Play size={15} fill="currentColor" /> {t('details.trailer')}
              </a>
            )}
            <IdChip id={meta.id} />
            {meta.behaviorHints?.defaultVideoId && meta.behaviorHints.defaultVideoId !== meta.id && <IdChip id={meta.behaviorHints.defaultVideoId} />}
          </div>
        </div>
      </div>
    </section>
  );
}

function People({ meta }: { meta: FullMeta }) {
  const { t } = useI18n();
  const cast = meta.app_extras?.cast ?? [];
  const crew = [
    ...(meta.director?.length ? [[t('details.directors'), meta.director.join(', ')]] : []),
    ...(meta.writer?.length ? [[t(meta.type === 'movie' ? 'details.writers' : 'details.creators'), meta.writer.join(', ')]] : []),
  ];
  if (!cast.length && !crew.length) return null;
  return (
    <section className={`${CARD} p-4 sm:p-5 flex flex-col gap-4`}>
      {crew.length > 0 && (
        <dl className="grid sm:grid-cols-2 gap-3 text-sm">
          {crew.map(([k, v]) => (
            <div key={k}>
              <dt className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{k}</dt>
              <dd className="text-gray-800 dark:text-gray-100">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {cast.length > 0 && (
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">{t('details.cast')}</h2>
          <ul className="flex gap-3 overflow-x-auto scrollbar-none -mx-1 px-1 pb-1">
            {cast.map((p) => (
              <li key={p.tmdbId} className="w-20 shrink-0 text-center">
                {p.photo ? (
                  <img src={p.photo} alt="" loading="lazy" className="w-16 h-16 mx-auto rounded-full object-cover bg-gray-100 dark:bg-gray-800" />
                ) : (
                  <div className="w-16 h-16 mx-auto rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-lg font-semibold text-gray-400">
                    {p.name.slice(0, 1)}
                  </div>
                )}
                <p className="mt-1.5 text-xs font-medium text-gray-800 dark:text-gray-100 leading-tight line-clamp-2">{p.name}</p>
                {p.character && <p className="text-[11px] text-gray-500 dark:text-gray-400 leading-tight line-clamp-2">{p.character}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Episodes({ meta }: { meta: FullMeta }) {
  const { t, lang } = useI18n();
  const videos = meta.videos ?? [];
  const seasons = useMemo(() => [...new Set(videos.map((v) => v.season))].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b)), [videos]);
  const [season, setSeason] = useState(() => seasons.find((s) => s > 0) ?? seasons[0] ?? 1);
  if (!videos.length) return null;
  const list = videos.filter((v) => v.season === season);
  const kitsu = videos.filter((v) => v.id.startsWith('kitsu:'));
  const entries = [...new Set(kitsu.map((v) => v.id.split(':')[1]))];
  const poster = meta.app_extras?.seasonPosters?.[String(season)];
  const date = (v: MetaVideo) => (v.released ? new Date(v.released).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' }) : undefined);
  const future = (v: MetaVideo) => v.released && new Date(v.released).getTime() > Date.now();

  return (
    <section className={`${CARD} p-4 sm:p-5 flex flex-col gap-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-gray-800 dark:text-gray-100">{t('details.episodes', { n: videos.length })}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {kitsu.length
            ? t('details.kitsu_ids', { n: kitsu.length, entries: entries.map((e) => `kitsu:${e}`).join(', ') })
            : t('details.plain_ids')}
        </p>
      </div>
      <div className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1">
        {seasons.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setSeason(s)}
            className={`shrink-0 h-8 px-3 rounded-full text-sm font-medium transition-colors ${
              s === season ? 'bg-accent-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
          >
            {s === 0 ? t('details.specials') : t('details.season', { n: s })}
          </button>
        ))}
      </div>
      <div className="flex gap-4">
        {poster && <img src={poster} alt="" className="hidden lg:block w-36 self-start aspect-[2/3] object-cover rounded-xl shrink-0" />}
        <ul className="flex-1 min-w-0 divide-y divide-gray-100 dark:divide-gray-800">
          {list.map((v) => (
            <li key={v.id} className={`flex gap-3 py-3 first:pt-0 last:pb-0 ${future(v) ? 'opacity-60' : ''}`}>
              {v.thumbnail ? (
                <img src={v.thumbnail} alt="" loading="lazy" className="w-28 sm:w-40 aspect-video object-cover rounded-lg bg-gray-100 dark:bg-gray-800 shrink-0" />
              ) : (
                <div className="w-28 sm:w-40 aspect-video rounded-lg bg-gray-100 dark:bg-gray-800 shrink-0 flex items-center justify-center text-gray-400 text-sm font-semibold">{v.episode}</div>
              )}
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-xs font-semibold text-gray-400 tabular-nums">{v.episode}</span>
                  <span className="font-medium text-gray-800 dark:text-gray-100 leading-snug">{v.title}</span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{[date(v), v.runtime].filter(Boolean).join(' · ')}</p>
                {v.overview && <p className="hidden sm:block text-xs text-gray-600 dark:text-gray-300 line-clamp-2">{v.overview}</p>}
                <div><IdChip id={v.id} /></div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function Details() {
  const { t } = useI18n();
  const { current } = useProfiles();
  const [params, setParams] = useSearchParams();
  const type = (params.get('type') as Kind | null) ?? 'series';
  const id = params.get('id');
  const [query, setQuery] = useState(id ?? '');
  const [idType, setIdType] = useState<Kind>(type);
  const [results, setResults] = useState<FindResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [meta, setMeta] = useState<FullMeta | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle');
  const input = useRef<HTMLInputElement>(null);
  const isId = ID_RE.test(query.trim());

  useEffect(() => {
    if (pointerFine() && !id) input.current?.focus();
  }, [id]);

  // Search by name while typing (not for IDs).
  useEffect(() => {
    const q = query.trim();
    if (!current || !q || isId || q === id) {
      setResults(null);
      return;
    }
    let live = true;
    setSearching(true);
    const timer = setTimeout(() => {
      api<{ results: FindResult[] }>(`/profiles/${current.slug}/find?q=${encodeURIComponent(q)}`)
        .then((r) => live && setResults(r.results))
        .catch(() => live && setResults([]))
        .finally(() => live && setSearching(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, isId, current, id]);

  // Load the selected title.
  useEffect(() => {
    if (!current || !id) {
      setMeta(null);
      setState('idle');
      return;
    }
    let live = true;
    setState('loading');
    api<{ meta: FullMeta }>(`/profiles/${current.slug}/meta/${type}/${encodeURIComponent(id)}`)
      .then((r) => {
        if (!live) return;
        setMeta(r.meta);
        setState('idle');
      })
      .catch((e) => live && setState(e instanceof ApiError && e.status === 404 ? 'missing' : 'error'));
    return () => {
      live = false;
    };
  }, [current, type, id]);

  const open = (k: Kind, i: string) => {
    setResults(null);
    setQuery(i);
    setParams({ type: k, id: i });
  };

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-800 dark:text-gray-100">{t('details.title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('details.subtitle')}</p>
      </div>

      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (isId) open(idType, query.trim());
        }}
      >
        <div className="relative flex-1 min-w-0 basis-64">
          <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            ref={input}
            className={`${INPUT} pl-10 pr-10`}
            value={query}
            placeholder={t('details.search')}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {searching ? (
            <Loader2 size={16} className="absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />
          ) : query ? (
            <button type="button" className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600" onClick={() => setQuery('')} aria-label={t('common.close')}>
              <X size={16} />
            </button>
          ) : null}
        </div>
        {isId && (
          <>
            <Segmented value={idType} onChange={setIdType} options={[{ value: 'movie', label: t('type.movie') }, { value: 'series', label: t('type.series') }]} />
            <button type="submit" className="inline-flex items-center gap-2 h-10 px-4 rounded-xl text-sm font-semibold bg-accent-600 hover:bg-accent-700 text-white">{t('details.open')}</button>
          </>
        )}
      </form>

      {results && (
        results.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('editor.no_results')}</p>
        ) : (
          <ul className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
            {results.map((r) => (
              <li key={`${r.type}:${r.id}`}>
                <button type="button" onClick={() => open(r.type, r.id)} className="w-full text-left group">
                  {r.poster ? (
                    <img src={r.poster} alt="" loading="lazy" className="w-full aspect-[2/3] object-cover rounded-lg bg-gray-100 dark:bg-gray-800 group-hover:ring-2 ring-accent-600" />
                  ) : (
                    <div className="w-full aspect-[2/3] rounded-lg bg-gray-100 dark:bg-gray-800 group-hover:ring-2 ring-accent-600" />
                  )}
                  <p className="mt-1 text-xs font-medium text-gray-800 dark:text-gray-100 line-clamp-2">{r.name}</p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">{[t(`type.${r.type}`), r.year].filter(Boolean).join(' · ')}</p>
                </button>
              </li>
            ))}
          </ul>
        )
      )}

      {!results && state === 'loading' && <div className="flex justify-center py-16 text-gray-400"><Loader2 className="animate-spin" /></div>}
      {!results && state === 'missing' && <p className={`${CARD} p-5 text-sm text-gray-500 dark:text-gray-400`}>{t('details.missing')}</p>}
      {!results && state === 'error' && <p className={`${CARD} p-5 text-sm text-red-600 dark:text-red-400`}>{t('common.error')}</p>}
      {!results && state === 'idle' && meta && (
        <>
          <Hero meta={meta} />
          <People meta={meta} />
          <Episodes key={meta.id} meta={meta} />
        </>
      )}
      {!results && !id && <p className="text-sm text-gray-400">{t('details.hint')}</p>}
    </div>
  );
}
