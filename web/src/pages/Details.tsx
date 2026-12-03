// Search: the profile's search rows as a client shows them; a title opens its page (meta resource) with every
// episode's ID, so a missing stream can be traced to the ID the stream addons receive. With an empty box, the last
// titles opened and the last searches (kept in this browser).
import { peek, remember } from '../memo';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Copy, History, Loader2, Play, Search, Star, Trash2, X } from 'lucide-react';
import { ApiError, api, type FindRow, type FullMeta, type Kind, type MetaVideo } from '../api';
import { useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { BTN_PRIMARY, H1, INPUT, copyToClipboard } from '../ui';
import { Segmented } from '../components/RowEditor';
import { InfoTip } from '../components/InfoTip';
import { useDragScroll } from '../components/PosterStrip';
import { addSearch, addTitle, clearRecent, loadRecent, removeSearch, type Recent } from '../recent';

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
      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full font-mono text-[11px] whitespace-nowrap transition-colors ${
        anime ? 'bg-accent-400/15 text-accent-700 dark:text-accent-300' : 'bg-black/5 text-gray-600 dark:bg-white/10 dark:text-gray-300'
      } hover:brightness-110`}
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
    <section className="relative overflow-hidden rounded-3xl bg-gray-900 text-white min-h-[380px] flex animate-fadeIn">
      {meta.background && <img src={meta.background} alt="" className="absolute inset-0 w-full h-full object-cover opacity-70" />}
      <div className="absolute inset-0 bg-gradient-to-r from-black/90 via-black/60 to-black/10" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent" />
      <div className="relative flex gap-6 p-6 sm:p-9 items-end w-full">
        {meta.poster && <img src={meta.poster} alt="" className="hidden sm:block w-36 lg:w-44 aspect-[2/3] object-cover rounded-xl shadow-2xl shrink-0" />}
        <div className="min-w-0 flex flex-col gap-3 max-w-2xl">
          {meta.logo ? (
            <img src={meta.logo} alt={meta.name} className="max-h-20 sm:max-h-24 max-w-[80%] object-contain object-left drop-shadow-lg" />
          ) : (
            <h2 className="font-display text-3xl sm:text-4xl font-medium leading-tight drop-shadow">{meta.name}</h2>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white/85">
            {meta.imdbRating && (
              <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                <Star size={14} fill="currentColor" /> {meta.imdbRating}
              </span>
            )}
            {facts.map((f) => <span key={f}>{f}</span>)}
          </div>
          {meta.genres && meta.genres.length > 0 && <p className="text-sm text-white/70">{meta.genres.join(' · ')}</p>}
          {meta.description && <p className="text-sm leading-relaxed text-white/85 line-clamp-4">{meta.description}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {trailer && (
              <a
                href={`https://www.youtube.com/watch?v=${trailer.ytId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-10 px-4 rounded-full bg-white text-gray-900 text-sm font-semibold hover:bg-white/90 active:scale-95 transition-transform"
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
    <section className="flex flex-col gap-5">
      {crew.length > 0 && (
        <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm">
          {crew.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[13px] text-gray-500 dark:text-gray-400">{k}</dt>
              <dd className="font-medium text-gray-900 dark:text-white">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {cast.length > 0 && (
        <div>
          <h2 className="font-display text-lg font-medium text-gray-900 dark:text-white mb-3">{t('details.cast')}</h2>
          <ul className="flex gap-4 overflow-x-auto -mx-2 px-2 pt-2 -mt-2 pb-1">
            {cast.map((p) => (
              <li key={p.tmdbId} className="w-24 shrink-0 text-center">
                {p.photo ? (
                  <img src={p.photo} alt="" loading="lazy" className="lift w-20 h-20 mx-auto rounded-full object-cover bg-gray-100 dark:bg-gray-800" />
                ) : (
                  <div className="w-20 h-20 mx-auto rounded-full bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-xl font-semibold text-gray-400">
                    {p.name.slice(0, 1)}
                  </div>
                )}
                <p className="mt-2 text-[13px] font-medium text-gray-900 dark:text-white leading-tight line-clamp-2">{p.name}</p>
                {p.character && <p className="mt-0.5 text-[12px] text-gray-500 dark:text-gray-400 leading-tight line-clamp-2">{p.character}</p>}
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
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <h2 className="flex items-center gap-2 font-display text-lg font-medium text-gray-900 dark:text-white">
          {t('details.episodes', { n: videos.length })}
          <InfoTip label={t('details.episodes', { n: videos.length })}>
            {kitsu.length ? t('details.kitsu_ids', { n: kitsu.length, entries: entries.map((e) => `kitsu:${e}`).join(', ') }) : t('details.plain_ids')}
          </InfoTip>
        </h2>
        {seasons.length > 1 && (
          <div className="max-w-full overflow-x-auto">
            <Segmented
              value={String(season)}
              onChange={(v) => setSeason(Number(v))}
              options={seasons.map((s) => ({ value: String(s), label: s === 0 ? t('details.specials') : t('details.season', { n: s }) }))}
            />
          </div>
        )}
      </div>
      <div className="flex gap-4">
        {poster && <img src={poster} alt="" className="hidden lg:block w-40 self-start aspect-[2/3] object-cover rounded-2xl shrink-0 mt-4" />}
        <ul className="flex-1 min-w-0">
          {list.map((v) => (
            <li key={v.id} className={`flex gap-4 py-4 border-t border-gray-200 dark:border-white/[0.07] ${future(v) ? 'opacity-60' : ''}`}>
              {v.thumbnail ? (
                <img src={v.thumbnail} alt="" loading="lazy" className="lift w-28 sm:w-44 aspect-video object-cover rounded-xl bg-gray-100 dark:bg-gray-800 shrink-0" />
              ) : (
                <div className="w-28 sm:w-44 aspect-video rounded-xl bg-gray-100 dark:bg-gray-800 shrink-0 flex items-center justify-center text-gray-400 text-sm font-semibold">{v.episode}</div>
              )}
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-xs font-semibold text-gray-400 tabular-nums">{v.episode}</span>
                  <span className="font-semibold text-gray-900 dark:text-white leading-snug">{v.title}</span>
                </div>
                <p className="text-[13px] text-gray-500 dark:text-gray-400">{[date(v), v.runtime].filter(Boolean).join(' · ')}</p>
                {v.overview && <p className="hidden sm:block text-[13px] text-gray-600 dark:text-gray-300 line-clamp-2">{v.overview}</p>}
                <div><IdChip id={v.id} /></div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ResultRow({ row, onOpen }: { row: FindRow; onOpen: (k: Kind, id: string) => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLUListElement>(null);
  useDragScroll(ref as React.RefObject<HTMLDivElement | null>, false);
  return (
    <section>
      <h2 className="font-display text-lg font-medium text-gray-900 dark:text-white mb-3">
        {[row.name, t(`type.${row.type}`)].filter(Boolean).join(' · ')}
      </h2>
      <ul ref={ref} className="flex gap-3 overflow-x-auto select-none [@media(hover:hover)]:cursor-grab data-[dragging]:cursor-grabbing data-[dragging]:*:pointer-events-none -mx-2 px-2 pt-2 -mt-2 pb-1">
        {row.items.map((r) => (
          <li key={r.id} className="shrink-0 w-[104px] sm:w-[124px] lg:w-[136px]">
            <button type="button" onClick={() => onOpen(r.type, r.id)} className="w-full text-left">
              {r.poster ? (
                <img src={r.poster} alt="" loading="lazy" draggable={false} className="lift w-full aspect-[2/3] object-cover rounded-xl bg-gray-100 dark:bg-gray-800" />
              ) : (
                <div className="lift w-full aspect-[2/3] rounded-xl bg-gray-100 dark:bg-gray-800" />
              )}
              <p className="mt-2 text-[13px] font-semibold text-gray-900 dark:text-white line-clamp-2">{r.name}</p>
              {r.year && <p className="text-[12px] text-gray-500 dark:text-gray-400">{r.year}</p>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentView({ recent, onOpen, onSearch, onRemove, onClear }: { recent: Recent; onOpen: (k: Kind, id: string) => void; onSearch: (q: string) => void; onRemove: (q: string) => void; onClear: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLUListElement>(null);
  useDragScroll(ref as React.RefObject<HTMLDivElement | null>, false);
  return (
    <section className="flex flex-col gap-4 animate-fadeIn">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-display text-lg font-medium text-white">{t('details.recent')}</h2>
        <button type="button" onClick={onClear} className="press inline-flex items-center gap-1.5 h-8 px-2.5 -mr-2.5 rounded-lg whitespace-nowrap text-[13px] text-gray-500 hover:text-gray-100 hover:bg-white/[0.06]">
          <Trash2 size={14} /> {t('details.clear_recent')}
        </button>
      </div>
      {recent.searches.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {recent.searches.map((q) => (
            <span key={q} className="btn-key inline-flex items-center h-8 rounded-lg text-sm text-gray-300">
              <button type="button" onClick={() => onSearch(q)} className="inline-flex items-center gap-1.5 h-full pl-3 pr-1.5">
                <History size={13} className="text-gray-500" /> {q}
              </button>
              <button type="button" onClick={() => onRemove(q)} aria-label={t('common.close')} className="h-full pl-0.5 pr-2 text-gray-500 hover:text-gray-100">
                <X size={13} />
              </button>
            </span>
          ))}
        </div>
      )}
      {recent.titles.length > 0 && (
        <ul ref={ref} className="flex gap-3 overflow-x-auto select-none [@media(hover:hover)]:cursor-grab data-[dragging]:cursor-grabbing data-[dragging]:*:pointer-events-none -mx-2 px-2 pt-2 pb-1">
          {recent.titles.map((r) => (
            <li key={`${r.type}:${r.id}`} className="shrink-0 w-[104px] sm:w-[124px] lg:w-[136px]">
              <button type="button" onClick={() => onOpen(r.type, r.id)} className="w-full text-left">
                {r.poster ? (
                  <img src={r.poster} alt="" loading="lazy" draggable={false} className="lift w-full aspect-[2/3] object-cover rounded-xl bg-gray-800" />
                ) : (
                  <div className="lift w-full aspect-[2/3] rounded-xl bg-gray-800" />
                )}
                <p className="mt-2 text-[13px] font-semibold text-white line-clamp-2">{r.name}</p>
                {r.year && <p className="text-[12px] text-gray-400">{r.year}</p>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Details() {
  const { t } = useI18n();
  const { current } = useProfiles();
  const [params, setParams] = useSearchParams();
  const type = (params.get('type') as Kind | null) ?? 'series';
  const id = params.get('id');
  // What the box shows: the search that led to the open title (never the title's ID, unless it was typed).
  const urlQuery = params.get('q') ?? '';
  const [query, setQuery] = useState(urlQuery);
  const [idType, setIdType] = useState<Kind>(type);
  const [rows, setRows] = useState<FindRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [meta, setMeta] = useState<FullMeta | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'missing' | 'error'>('idle');
  const [recent, setRecent] = useState<Recent>({ searches: [], titles: [] });
  useEffect(() => {
    if (current) setRecent(loadRecent(current.slug));
  }, [current]);
  const isId = ID_RE.test(query.trim());
  // A title is open and the box still holds the search that led to it: show the title, not the results.
  const viewing = !!id && query === urlQuery;

  // The box follows the URL (back/forward).
  useEffect(() => {
    setQuery(urlQuery);
  }, [urlQuery, id]);

  // The typed search goes in the URL, so going back from a title returns to its results. Typing over an open
  // title adds a history entry (back returns to the title); otherwise the entry is replaced.
  useEffect(() => {
    if (isId || viewing) return;
    const timer = setTimeout(() => {
      if (query.trim()) {
        if (query !== urlQuery || id) setParams({ q: query }, { replace: !id });
      } else if (urlQuery && !id) setParams({}, { replace: true });
    }, 350);
    return () => clearTimeout(timer);
  }, [query, isId, viewing, id, urlQuery, setParams]);

  // Search by name while typing (not for IDs): the profile's search rows, as a client shows them.
  useEffect(() => {
    const q = query.trim();
    if (!current || !q || isId || viewing) {
      setRows(null);
      setSearching(false);
      return;
    }
    let live = true;
    // A search made before (back from a title) shows at once, without waiting.
    const path = `/profiles/${current.slug}/find?q=${encodeURIComponent(q)}`;
    const known = peek<FindRow[]>(path);
    if (known) {
      setRows(known);
      setSearching(false);
      return;
    }
    setSearching(true);
    const timer = setTimeout(() => {
      api<{ rows: FindRow[] }>(path)
        .then((r) => {
          remember(path, r.rows);
          if (live) setRows(r.rows);
        })
        .catch(() => live && setRows([]))
        .finally(() => live && setSearching(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, isId, current, viewing]);

  // Load the selected title.
  useEffect(() => {
    if (!current || !id) {
      setMeta(null);
      setState('idle');
      return;
    }
    let live = true;
    const path = `/profiles/${current.slug}/meta/${type}/${encodeURIComponent(id)}`;
    const known = peek<FullMeta>(path);
    if (known) {
      setMeta(known);
      setState('idle');
    } else setState('loading');
    api<{ meta: FullMeta }>(path)
      .then((r) => {
        remember(path, r.meta);
        if (!live) return;
        setMeta(r.meta);
        setState('idle');
        const m = r.meta;
        setRecent(addTitle(current.slug, { type, id, name: m.name, poster: m.poster, year: m.releaseInfo?.slice(0, 4) }));
      })
      .catch((e) => live && setState(e instanceof ApiError && e.status === 404 ? 'missing' : 'error'));
    return () => {
      live = false;
    };
  }, [current, type, id]);

  const open = (k: Kind, i: string) => {
    if (current && query.trim() && !isId) setRecent(addSearch(current.slug, query));
    setRows(null);
    setParams({ q: query, type: k, id: i });
  };

  return (
    <div className="flex flex-col gap-8">
      <h1 className={`${H1} flex items-center gap-3`}>
        {t('details.title')}
        <InfoTip label={t('details.title')}>{t('details.subtitle')}</InfoTip>
      </h1>

      <form
        className="flex flex-wrap items-center gap-2.5 -mt-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (isId && !viewing) open(idType, query.trim());
        }}
      >
        <div className="relative flex-1 min-w-0 basis-64">
          <Search size={18} className="absolute left-5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            className={`${INPUT} !rounded-full h-12 pl-12 pr-12 text-base`}
            value={query}
            placeholder={t('details.search')}
            onChange={(e) => setQuery(e.target.value)}
            spellCheck={false}
          />
          {searching ? (
            <Loader2 size={16} className="absolute right-5 top-1/2 -translate-y-1/2 animate-spin text-gray-400" />
          ) : query ? (
            <button type="button" className="absolute right-4 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600" onClick={() => setQuery('')} aria-label={t('common.close')}>
              <X size={16} />
            </button>
          ) : null}
        </div>
        {isId && !viewing && (
          <>
            <Segmented value={idType} onChange={setIdType} options={[{ value: 'movie', label: t('type.movie') }, { value: 'series', label: t('type.series') }]} />
            <button type="submit" className={BTN_PRIMARY}>{t('details.open')}</button>
          </>
        )}
      </form>

      {rows && (
        rows.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('editor.no_results')}</p>
        ) : (
          <div className="flex flex-col gap-8 stagger">
            {rows.map((r) => <ResultRow key={`${r.type}:${r.name}`} row={r} onOpen={open} />)}
          </div>
        )
      )}

      {current && !id && !query.trim() && (recent.titles.length > 0 || recent.searches.length > 0) && (
        <RecentView recent={recent} onOpen={(k, i) => setParams({ type: k, id: i })} onSearch={setQuery} onRemove={(q) => setRecent(removeSearch(current.slug, q))} onClear={() => setRecent(clearRecent(current.slug))} />
      )}

      {!rows && state === 'loading' && <div className="flex justify-center py-16 text-gray-400"><Loader2 className="animate-spin" /></div>}
      {!rows && state === 'missing' && <p className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400"><span className="w-[7px] h-[7px] rounded-full bg-gray-400" /> {t('details.missing')} <InfoTip label={t('details.missing')}>{t('details.missing_info')}</InfoTip></p>}
      {!rows && state === 'error' && <p className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400"><span className="w-[7px] h-[7px] rounded-full bg-red-500" /> {t('common.error')}</p>}
      {!rows && state === 'idle' && meta && (
        <>
          <Hero meta={meta} />
          <People meta={meta} />
          <Episodes key={meta.id} meta={meta} />
        </>
      )}
    </div>
  );
}
