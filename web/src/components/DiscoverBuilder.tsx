// Guided form for TMDB /discover: sort, genres (click: include, again: exclude, again: off), release period with
// rolling dates, minimum rating and votes, original language, streaming services. It reads and writes the same
// key/value parameters the profile stores; parameters it doesn't know stay in the advanced list (see KNOWN).
import { useEffect, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { api, type Kind } from '../api';
import { useI18n } from '../i18n';
import { INPUT, LABEL } from '../ui';
import { Segmented } from './RowEditor';
import { InfoTip } from './InfoTip';

type Pairs = [string, string][];
interface Options { genres: Record<Kind, Array<{ id: number; name: string }>>; services: Array<{ label: string; provider: string }> }

const dateKeys = (type: Kind) => (type === 'movie' ? ['primary_release_date.gte', 'primary_release_date.lte'] : ['first_air_date.gte', 'first_air_date.lte']);

/** Parameters the guided form edits; the others are shown as advanced filters. */
const KNOWN = new Set([
  'sort_by', 'with_genres', 'without_genres', 'primary_release_date.gte', 'primary_release_date.lte', 'first_air_date.gte',
  'first_air_date.lte', 'vote_average.gte', 'vote_count.gte', 'with_original_language', 'with_watch_providers', 'watch_region',
  'with_watch_monetization_types',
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
  if (periodOf(type, params) !== 'other') return KNOWN;
  const out = new Set(KNOWN);
  for (const k of dateKeys(type)) out.delete(k);
  return out;
}

const LANGS = ['it', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'zh', 'hi'];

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

  const chip = 'h-8 px-3 rounded-full text-sm font-medium transition-colors inline-flex items-center gap-1';
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
    } catch {
      return code;
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          <span className={LABEL}>{t('discover.sort')}</span>
          <select className={INPUT} value={get('sort_by')} onChange={(e) => put({ sort_by: e.target.value })}>
            <option value="">{t('discover.sort_default')}</option>
            {SORTS[type].map((s) => <option key={s} value={s}>{t(`discover.sort_${s.split('.')[0]}`)}</option>)}
          </select>
        </label>
        <label>
          <span className={LABEL}>{t('discover.language')}</span>
          <select className={INPUT} value={get('with_original_language')} onChange={(e) => put({ with_original_language: e.target.value })}>
            <option value="">{t('discover.any')}</option>
            {LANGS.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}
          </select>
        </label>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className={`${LABEL} !mb-0 flex items-center gap-2`}>{t('discover.genres')} <InfoTip label={t('discover.genres')}>{t('discover.genres_hint')}</InfoTip></span>
          {included.length > 1 && (
            <Segmented
              value={any ? 'any' : 'all'}
              onChange={(v) => put({ with_genres: included.join(v === 'any' ? '|' : ',') })}
              options={[{ value: 'all', label: t('discover.all') }, { value: 'any', label: t('discover.any_of') }]}
            />
          )}
        </div>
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
                className={`${chip} ${
                  state === 'in'
                    ? 'bg-accent-400 text-gray-950'
                    : state === 'out'
                      ? 'bg-red-100 dark:bg-red-400/15 text-red-700 dark:text-red-300 line-through'
                      : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                {state === 'in' && <Plus size={13} />}
                {state === 'out' && <Minus size={13} />}
                {g.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end">
        <label>
          <span className={LABEL}>{t('discover.period')}</span>
          <select
            className={INPUT}
            value={period}
            onChange={(e) => {
              const v = e.target.value;
              if (v === 'other') return;
              if (v === 'custom') put({ [gteKey]: `${new Date().getFullYear() - 1}-01-01`, [lteKey]: `${new Date().getFullYear()}-12-31` });
              else put({ [gteKey]: PERIODS[v]?.[0] ?? '', [lteKey]: PERIODS[v]?.[1] ?? '' });
            }}
          >
            <option value="">{t('discover.any')}</option>
            {Object.keys(PERIODS).map((p) => <option key={p} value={p}>{t(`discover.${p}`)}</option>)}
            <option value="custom">{t('discover.years')}</option>
            {period === 'other' && <option value="other" disabled>{t('discover.other')}</option>}
          </select>
        </label>
        {period === 'custom' && (
          <div className="flex items-center gap-2">
            <input className={`${INPUT} w-24`} inputMode="numeric" value={year(gte)} placeholder={t('discover.from')} aria-label={t('discover.from')}
              onChange={(e) => put({ [gteKey]: /^\d{4}$/.test(e.target.value) ? `${e.target.value}-01-01` : e.target.value })} />
            <span className="text-gray-400">–</span>
            <input className={`${INPUT} w-24`} inputMode="numeric" value={year(lte)} placeholder={t('discover.to')} aria-label={t('discover.to')}
              onChange={(e) => put({ [lteKey]: /^\d{4}$/.test(e.target.value) ? `${e.target.value}-12-31` : e.target.value })} />
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className={LABEL}>{t('discover.min_rating')}</span>
          <input className={INPUT} type="number" min={0} max={10} step={0.5} value={get('vote_average.gte')} placeholder="—" onChange={(e) => put({ 'vote_average.gte': e.target.value })} />
        </label>
        <label>
          <span className={LABEL}>{t('discover.min_votes')}</span>
          <input className={INPUT} type="number" min={0} step={50} value={get('vote_count.gte')} placeholder="—" onChange={(e) => put({ 'vote_count.gte': e.target.value })} />
        </label>
      </div>

      <div>
        <span className={`${LABEL} flex items-center gap-2`}>{t('discover.services')} <InfoTip label={t('discover.services')}>{t('discover.services_hint')}</InfoTip></span>
        <div className="flex flex-wrap gap-1.5">
          {(options?.services ?? []).map((s) => {
            const on = s.provider.split('|').every((id) => providers.includes(id));
            return (
              <button
                key={s.provider}
                type="button"
                aria-pressed={on}
                onClick={() => toggleService(s.provider)}
                className={`${chip} ${on ? 'bg-accent-400 text-gray-950' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'}`}
              >
                {s.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
