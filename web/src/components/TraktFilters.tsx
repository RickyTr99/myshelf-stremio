// Filters of a Trakt list (most watched, trending…): genres and original languages (any of them), years, minimum
// Trakt rating. They are the query parameters Trakt's list endpoints accept; others stay as they are.
import type { Kind } from '../api';
import { useI18n } from '../i18n';
import { Disclosure, FIELD_CONTROL, Field } from './Field';

type Params = Record<string, string>;

const GENRES = [
  'action', 'adventure', 'animation', 'anime', 'comedy', 'crime', 'documentary', 'drama', 'family', 'fantasy', 'history',
  'horror', 'music', 'mystery', 'romance', 'science-fiction', 'sports', 'superhero', 'thriller', 'war', 'western',
];
const SERIES_GENRES = ['reality', 'talk-show'];
const LANGS = ['it', 'en', 'es', 'fr', 'de', 'pt', 'nl', 'da', 'sv', 'no', 'pl', 'tr', 'ja', 'ko', 'zh', 'hi'];

const CHIP = 'press h-7 px-2.5 rounded-md text-[13px] inline-flex items-center gap-1';
const CHIP_ON = 'bg-white dark:bg-gray-800 text-gray-900 dark:text-white shadow-[inset_0_0_0_1px_var(--color-accent-400)]';
const CHIP_OFF =
  'text-gray-600 dark:text-gray-400 shadow-[inset_0_0_0_1px_rgba(0,0,0,0.1)] dark:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] hover:text-gray-900 dark:hover:text-white dark:hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,0.2)]';

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export function TraktFilters({ type, params, onChange }: { type: Kind; params: Params; onChange: (p: Params) => void }) {
  const { t, lang } = useI18n();
  const put = (patch: Params) => {
    const next = { ...params, ...patch };
    for (const k of Object.keys(next)) if (!next[k]) delete next[k];
    onChange(next);
  };
  const toggle = (key: string, value: string) => {
    const cur = list(params[key]);
    put({ [key]: (cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value]).join(',') });
  };
  const languageName = (code: string) => {
    try {
      return new Intl.DisplayNames([lang], { type: 'language' }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const genreName = (g: string) => t(`trakt_genre.${g}`);

  const genres = list(params.genres);
  const langs = list(params.languages);
  const [from = '', to = ''] = (params.years ?? '').split('-');
  const years = (a: string, b: string) => put({ years: a || b ? `${a || '1900'}-${b || new Date().getFullYear() + 1}` : '' });
  const minRating = /^(\d+)-100$/.exec(params.ratings ?? '')?.[1];

  const chips = (values: string[], on: string[], key: string, label: (v: string) => string) => (
    <div className="flex flex-wrap gap-1.5">
      {[...new Set([...values, ...on])].map((v) => (
        <button key={v} type="button" aria-pressed={on.includes(v)} onClick={() => toggle(key, v)} className={`${CHIP} ${on.includes(v) ? CHIP_ON : CHIP_OFF}`}>
          {label(v)}
        </button>
      ))}
    </div>
  );

  return (
    <>
      <Disclosure label={t('discover.genres')} summary={genres.map(genreName).join(', ') || t('discover.any')}>
        {chips(type === 'series' ? [...GENRES, ...SERIES_GENRES] : GENRES, genres, 'genres', genreName)}
      </Disclosure>
      <Field label={t('editor.years')}>
        <span className="flex items-center gap-1.5">
          <input className={`${FIELD_CONTROL} w-20`} inputMode="numeric" value={from} placeholder={t('discover.from')} aria-label={t('discover.from')}
            onChange={(e) => years(e.target.value.replace(/\D/g, '').slice(0, 4), to)} />
          <span className="text-gray-400">–</span>
          <input className={`${FIELD_CONTROL} w-20`} inputMode="numeric" value={to} placeholder={t('discover.to')} aria-label={t('discover.to')}
            onChange={(e) => years(from, e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </span>
      </Field>
      <Field label={t('discover.min_rating')}>
        <input
          className={`${FIELD_CONTROL} w-24`}
          type="number"
          min={0}
          max={10}
          step={0.5}
          value={minRating ? String(Number(minRating) / 10) : ''}
          placeholder="—"
          onChange={(e) => put({ ratings: e.target.value ? `${Math.round(Number(e.target.value) * 10)}-100` : '' })}
        />
      </Field>
      <Disclosure label={t('discover.language')} summary={langs.map(languageName).join(', ') || t('discover.any')}>
        {chips(LANGS, langs, 'languages', languageName)}
      </Disclosure>
    </>
  );
}
