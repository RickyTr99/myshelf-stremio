// Guided form for TMDB /discover: sort, genres and topics (TMDB keywords; click: include, again: exclude, again: off),
// release period with
// rolling dates, minimum rating and votes, original languages (any of them), streaming services. It reads and writes the same
// key/value parameters the profile stores; parameters it doesn't know stay in the advanced list (see KNOWN).
import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { api, type Kind } from '../api';
import { useI18n } from '../i18n';
import { Segmented } from './RowEditor';
import { Disclosure, FIELD_CONTROL, Field } from './Field';
import { Select } from './Select';

type Pairs = [string, string][];
interface Options {
  genres: Record<Kind, Array<{ id: number; name: string }>>;
  services: Array<{ label: string; provider: string }>;
  topics: Array<{ key: string; keyword: string; name: string }>;
}
interface Keyword { id: string; name: string }

const dateKeys = (type: Kind) => (type === 'movie' ? ['primary_release_date.gte', 'primary_release_date.lte'] : ['first_air_date.gte', 'first_air_date.lte']);

/** Parameters the guided form edits; the others are shown as advanced filters. */
const KNOWN = new Set([
  'sort_by', 'with_genres', 'without_genres', 'primary_release_date.gte', 'primary_release_date.lte', 'first_air_date.gte',
  'first_air_date.lte', 'vote_average.gte', 'vote_count.gte', 'with_original_language', 'with_watch_providers', 'watch_region',
  'with_watch_monetization_types', 'with_keywords', 'without_keywords',
]);

const PERIODS: Record<string, [string, string]> = {
  released: ['', '$today'],
  last30: ['$today-30d', '$today'],
  last90: ['$today-90d', '$today'],
  last6m: ['$today-6m', '$today'],
  last1y: ['$today-1y', '$today'],
  next30: ['$today', '$today+30d'],
  next90: ['$today', '$today+90d'],
};

const isYear = (v: string, end: string) => !v || new RegExp(`^\\d{4}-${end}$`).test(v);

/** Release period of the parameters: a preset, whole years, or "other" (left to the advanced filters). */
function periodOf(type: Kind, params: Pairs): string {
  const [gk, lk] = dateKeys(type);
  const gte = params.find(([k]) => k === gk)?.[1] ?? '';
  const lte = params.find(([k]) => k === lk)?.[1] ?? '';
  if (!gte && !lte) return '';
  const preset = Object.entries(PERIODS).find(([, [a, b]]) => a === gte && b === lte)?.[0];
  if (preset) return preset;
  return isYear(gte, '01-01') && isYear(lte, '12-31') ? 'custom' : 'other';
}

/** Keys the guided form shows for these parameters (dates in an unknown form stay advanced). */
export function guidedKeys(type: Kind, params: Pairs): Set<string> {
  const out = new Set(KNOWN);
  if (periodOf(type, params) === 'other') for (const k of dateKeys(type)) out.delete(k);
  // Topics belong to documentaries; other rows keep their keywords among the advanced filters.
  if (!isDocumentary(params)) for (const k of TOPIC_KEYS) out.delete(k);
  return out;
}

const TOPIC_KEYS = ['with_keywords', 'without_keywords'];
const isDocumentary = (params: Pairs) => (params.find(([k]) => k === 'with_genres')?.[1] ?? '').split(/[,|]/).includes('99');

const LANGS = ['it', 'en', 'es', 'fr', 'de', 'pt', 'nl', 'da', 'sv', 'no', 'pl', 'tr', 'ja', 'ko', 'zh', 'hi'];

const SORTS: Record<Kind, string[]> = {
  movie: ['popularity.desc', 'vote_average.desc', 'primary_release_date.desc', 'revenue.desc', 'vote_count.desc'],
  series: ['popularity.desc', 'vote_average.desc', 'first_air_date.desc', 'vote_count.desc'],
};

const cache = new Map<string, Promise<Options>>();
function useOptions(slug: string): Options | null {
  const [o, setO] = useState<Options | null>(null);
  useEffect(() => {
    let live = true;
    if (!cache.has(slug)) cache.set(slug, api<Options>(`/profiles/${slug}/discover-options`));
    cache.get(slug)!.then((r) => live && setO(r)).catch(() => cache.delete(slug));
    return () => {
      live = false;
    };
  }, [slug]);
  return o;
}

export function DiscoverBuilder({ slug, type, params, onChange }: { slug: string; type: Kind; params: Pairs; onChange: (p: Pairs) => void }) {
  const { t, lang } = useI18n();
  const options = useOptions(slug);
  const get = (k: string) => params.find(([key]) => key === k)?.[1] ?? '';
  /** Set several parameters at once; empty values are removed. */
  const put = (values: Record<string, string>) => {
    let next = params.filter(([k]) => !(k in values));
    for (const [k, v] of Object.entries(values)) if (v) next = [...next, [k, v]];
    onChange(next);
  };

  // Genres: "a,b" = all of them, "a|b" = any of them.
  const withG = get('with_genres');
  const any = withG.includes('|');
  const included = withG.split(/[,|]/).filter(Boolean);
  const excluded = get('without_genres').split(/[,|]/).filter(Boolean);
  const cycle = (id: string) => {
    const inc = included.includes(id);
    const exc = excluded.includes(id);
    const nextInc = inc ? included.filter((x) => x !== id) : exc ? included : [...included, id];
    const nextExc = inc ? [...excluded, id] : exc ? excluded.filter((x) => x !== id) : excluded;
    put({ with_genres: nextInc.join(any ? '|' : ','), without_genres: nextExc.join(',') });
  };

  // Topics (TMDB keywords), same clicks as genres. "a|b" = any of them (kept "," if the row uses it).
  const withK = get('with_keywords');
  const kInc = withK.split(/[,|]/).filter(Boolean);
  const kExc = get('without_keywords').split(/[,|]/).filter(Boolean);
  const cycleTopic = (id: string) => {
    const inc = kInc.includes(id);
    const exc = kExc.includes(id);
    const nextInc = inc ? kInc.filter((x) => x !== id) : exc ? kInc : [...kInc, id];
    const nextExc = inc ? [...kExc, id] : exc ? kExc.filter((x) => x !== id) : kExc;
    put({ with_keywords: nextInc.join(withK.includes(',') ? ',' : '|'), without_keywords: nextExc.join(',') });
  };
  const presetName = (id: string) => {
    const p = options?.topics.find((x) => x.keyword === id);
    return p ? t(`discover.topic_${p.key}`) : undefined;
  };
  const [names, setNames] = useState<Record<string, string>>({});
  const unnamed = [...kInc, ...kExc].filter((id) => options && !presetName(id) && !names[id]).join(',');
  useEffect(() => {
    if (!unnamed) return;
    let live = true;
    api<{ keywords: Keyword[] }>(`/keywords?ids=${unnamed}`)
      .then((r) => live && setNames((n) => ({ ...n, ...Object.fromEntries(r.keywords.map((k) => [k.id, k.name])) })))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [unnamed]);
  const topicName = (id: string) => presetName(id) ?? names[id] ?? id;
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<Keyword[]>([]);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return setFound([]);
    let live = true;
    const timer = setTimeout(() => {
      api<{ keywords: Keyword[] }>(`/keywords?q=${encodeURIComponent(q)}`).then((r) => live && setFound(r.keywords)).catch(() => {});
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  // Topics are documentary sub-genres: the section shows only with Documentary (99) included.
  const documentary = isDocumentary(params);
  const topicIds = [...new Set([...(options?.topics ?? []).map((x) => x.keyword), ...kInc, ...kExc])];
  const topicSummary = [...kInc.map(topicName), ...kExc.map((id) => `−${topicName(id)}`)].join(', ') || t('discover.any');

  // Release period.
  const [gteKey, lteKey] = dateKeys(type);
  const gte = get(gteKey);
  const lte = get(lteKey);
  const period = periodOf(type, params);
  const year = (v: string) => (/^\d{4}/.test(v) ? v.slice(0, 4) : '');

  // Services: providers joined with "|", in the profile's country, subscription only.
  const providers = get('with_watch_providers').split('|').filter(Boolean);
  const toggleService = (provider: string) => {
    const ids = provider.split('|');
    const on = ids.every((id) => providers.includes(id));
    const next = on ? providers.filter((p) => !ids.includes(p)) : [...new Set([...providers, ...ids])];
    put({
      with_watch_providers: next.join('|'),
      watch_region: next.length ? get('watch_region') || '$region' : '',
      with_watch_monetization_types: next.length ? get('with_watch_monetization_types') || 'flatrate' : '',
    });
  };

  const chip = 'press h-7 px-2.5 rounded-md text-[13px] inline-flex items-center gap-1';
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  // Original languages: "a|b" = any of them.
  const langs = get('with_original_language').split(/[,|]/).filter(Boolean);
  const toggleLang = (code: string) =>
    put({ with_original_language: (langs.includes(code) ? langs.filter((l) => l !== code) : [...langs, code]).join('|') });
  const langSummary = langs.map(languageName).join(', ') || t('discover.any');

  const genreName = (id: string) => options?.genres[type].find((g) => String(g.id) === id)?.name ?? id;
  const genreSummary = [...included.map(genreName), ...excluded.map((id) => `−${genreName(id)}`)].join(', ') || t('discover.any');
  const serviceSummary =
    (options?.services ?? []).filter((s) => s.provider.split('|').every((id) => providers.includes(id))).map((s) => s.label).join(', ') ||
    t('discover.any');
  const chipState = (state: string) =>
    state === 'in'
      ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-[inset_0_0_0_1px_var(--color-accent-400)] [&>svg]:text-accent-500 dark:[&>svg]:text-accent-300'
      : state === 'out'
        ? 'text-red-600 dark:text-red-300 line-through shadow-[inset_0_0_0_1px_rgba(248,113,113,0.35)]'
        : chipOff;
  const chipOff = 'text-gray-600 dark:text-gray-400 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] hover:text-gray-900 dark:hover:text-white dark:hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]';

  return (
    <>
      <Field label={t('discover.sort')}>
        <Select className={FIELD_CONTROL} value={get('sort_by')} onChange={(v) => put({ sort_by: v })}>
          <option value="">{t('discover.sort_default')}</option>
          {SORTS[type].map((s) => <option key={s} value={s}>{t(`discover.sort_${s.split('.')[0]}`)}</option>)}
        </Select>
      </Field>

      <Disclosure label={t('discover.genres')} hint={t('discover.genres_hint')} summary={genreSummary}>
        {included.length > 1 && (
          <div className="mb-3">
            <Segmented
              value={any ? 'any' : 'all'}
              onChange={(v) => put({ with_genres: included.join(v === 'any' ? '|' : ',') })}
              options={[{ value: 'all', label: t('discover.all') }, { value: 'any', label: t('discover.any_of') }]}
            />
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {(options?.genres[type] ?? []).map((g) => {
            const id = String(g.id);
            const state = included.includes(id) ? 'in' : excluded.includes(id) ? 'out' : 'off';
            return (
              <button
                key={id}
                type="button"
                onClick={() => cycle(id)}
                aria-pressed={state !== 'off'}
                className={`${chip} ${chipState(state)}`}
              >
                {state === 'in' && <Plus size={13} />}
                {state === 'out' && <Minus size={13} />}
                {g.name}
              </button>
            );
          })}
        </div>
      </Disclosure>

      {documentary && (
      <Disclosure label={t('discover.topics')} hint={t('discover.genres_hint')} summary={topicSummary}>
        <div className="flex flex-wrap gap-1.5">
          {topicIds.map((id) => {
            const state = kInc.includes(id) ? 'in' : kExc.includes(id) ? 'out' : 'off';
            return (
              <button key={id} type="button" onClick={() => cycleTopic(id)} aria-pressed={state !== 'off'} className={`${chip} ${chipState(state)}`}>
                {state === 'in' && <Plus size={13} />}
                {state === 'out' && <Minus size={13} />}
                {topicName(id)}
              </button>
            );
          })}
        </div>
        <input
          className={`${FIELD_CONTROL} w-full mt-3`}
          type="search"
          value={query}
          placeholder={t('discover.topic_search')}
          aria-label={t('discover.topic_search')}
          onChange={(e) => setQuery(e.target.value)}
        />
        {found.filter((k) => !topicIds.includes(k.id)).length > 0 && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            {found.filter((k) => !topicIds.includes(k.id)).map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => {
                  setNames((n) => ({ ...n, [k.id]: k.name }));
                  cycleTopic(k.id);
                }}
                className={`${chip} ${chipOff}`}
              >
                <Plus size={13} />
                {k.name}
              </button>
            ))}
          </div>
        )}
      </Disclosure>
      )}

      <Field label={t('discover.period')}>
        {period === 'custom' && (
          <span className="flex items-center gap-1.5">
            <input className={`${FIELD_CONTROL} w-20`} inputMode="numeric" value={year(gte)} placeholder={t('discover.from')} aria-label={t('discover.from')}
              onChange={(e) => put({ [gteKey]: /^\d{4}$/.test(e.target.value) ? `${e.target.value}-01-01` : e.target.value })} />
            <span className="text-gray-400">–</span>
            <input className={`${FIELD_CONTROL} w-20`} inputMode="numeric" value={year(lte)} placeholder={t('discover.to')} aria-label={t('discover.to')}
              onChange={(e) => put({ [lteKey]: /^\d{4}$/.test(e.target.value) ? `${e.target.value}-12-31` : e.target.value })} />
          </span>
        )}
        <Select
          className={FIELD_CONTROL}
          value={period}
          onChange={(v) => {
            if (v === 'other') return;
            if (v === 'custom') put({ [gteKey]: `${new Date().getFullYear() - 1}-01-01`, [lteKey]: `${new Date().getFullYear()}-12-31` });
            else put({ [gteKey]: PERIODS[v]?.[0] ?? '', [lteKey]: PERIODS[v]?.[1] ?? '' });
          }}
        >
          <option value="">{t('discover.any')}</option>
          {Object.keys(PERIODS).map((p) => <option key={p} value={p}>{t(`discover.${p}`)}</option>)}
          <option value="custom">{t('discover.years')}</option>
          {period === 'other' && <option value="other" disabled>{t('discover.other')}</option>}
        </Select>
      </Field>

      <Disclosure label={t('discover.services')} hint={t('discover.services_hint')} summary={serviceSummary}>
        <div className="flex flex-wrap gap-1.5">
          {(options?.services ?? []).map((s) => {
            const on = s.provider.split('|').every((id) => providers.includes(id));
            return (
              <button
                key={s.provider}
                type="button"
                aria-pressed={on}
                onClick={() => toggleService(s.provider)}
                className={`${chip} ${on ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-[inset_0_0_0_1px_var(--color-accent-400)]' : chipOff}`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </Disclosure>

      <Field label={t('discover.min_rating')}>
        <input className={`${FIELD_CONTROL} w-24`} type="number" min={0} max={10} step={0.5} value={get('vote_average.gte')} placeholder="—" onChange={(e) => put({ 'vote_average.gte': e.target.value })} />
      </Field>
      <Field label={t('discover.min_votes')}>
        <input className={`${FIELD_CONTROL} w-24`} type="number" min={0} step={50} value={get('vote_count.gte')} placeholder="—" onChange={(e) => put({ 'vote_count.gte': e.target.value })} />
      </Field>
      <Disclosure label={t('discover.language')} summary={langSummary}>
        <div className="flex flex-wrap gap-1.5">
          {[...new Set([...LANGS, ...langs])].map((l) => {
            const on = langs.includes(l);
            return (
              <button
                key={l}
                type="button"
                aria-pressed={on}
                onClick={() => toggleLang(l)}
                className={`${chip} ${on ? 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-[inset_0_0_0_1px_var(--color-accent-400)]' : chipOff}`}
              >
                {languageName(l)}
              </button>
            );
          })}
        </div>
      </Disclosure>
    </>
  );
}
