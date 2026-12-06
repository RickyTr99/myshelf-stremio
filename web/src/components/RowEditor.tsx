// Popup to create a row or edit one: source, name, options, and a live preview of the row as edited.
// Nothing is saved here: "Apply" puts the row in the page's draft, saved with the rest of the home.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, RotateCcw, Search, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { api, type Builtins, type CatalogDef, type Family, type Kind } from '../api';
import { useI18n } from '../i18n';
import { BTN_GHOST, BTN_ICON, BTN_PRIMARY, BTN_SECONDARY, CHIP, INPUT, LABEL } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { DiscoverBuilder, guidedKeys } from './DiscoverBuilder';
import { Disclosure, FIELD_CONTROL, FIELD_LIST, Field, FieldList } from './Field';
import { Select } from './Select';
import { Modal } from './Modal';
import { ListEditor, parseListText } from './ListEditor';
import { PosterStrip } from './PosterStrip';
import { Toggle } from './Toggle';
import { TraktFilters } from './TraktFilters';
import { ViewerPicker } from './ViewerPicker';

interface AddonCatalog { id: string; type: string; name: string }

export const keyOf = (c: { type: string; id: string }) => `${c.type}:${c.id}`;

const SOURCE_KINDS = ['builtin', 'tmdb', 'trakt', 'mdblist', 'tmdb_collections', 'anime_airing', 'chart', 'addon', 'list', 'merged', 'foryou'] as const;
type SourceKind = (typeof SOURCE_KINDS)[number];

const FAMILIES: Family[] = ['foryou', 'tmdb', 'genre', 'service', 'chart', 'studio', 'franchise', 'network', 'trakt', 'anime'];

const TMDB_PATHS = [
  '/discover/movie', '/discover/tv', '/trending/movie/week', '/trending/tv/week', '/trending/movie/day', '/trending/tv/day',
  '/movie/popular', '/movie/top_rated', '/movie/now_playing', '/movie/upcoming', '/tv/popular', '/tv/top_rated',
  '/tv/on_the_air', '/tv/airing_today',
];
const TMDB_PARAMS = [
  'sort_by', 'with_genres', 'without_genres', 'with_keywords', 'with_companies', 'with_networks', 'with_watch_providers',
  'watch_region', 'with_watch_monetization_types', 'with_original_language', 'vote_count.gte', 'vote_average.gte',
  'primary_release_date.gte', 'primary_release_date.lte', 'first_air_date.gte', 'first_air_date.lte', 'with_release_type',
  'region', 'with_runtime.gte',
];
/** TMDB lists offered by name; any other path is "custom". */
const TMDB_LISTS: Record<Kind, string[]> = {
  movie: ['/discover/movie', '/movie/popular', '/trending/movie/week', '/trending/movie/day', '/movie/top_rated', '/movie/now_playing', '/movie/upcoming'],
  series: ['/discover/tv', '/tv/popular', '/trending/tv/week', '/trending/tv/day', '/tv/top_rated', '/tv/on_the_air', '/tv/airing_today'],
};
/** Translation key of a TMDB list: /trending/tv/week → trending_week, /movie/popular → popular. */
const listKey = (path: string) => {
  const parts = path.split('/').filter(Boolean);
  return parts[0] === 'discover' ? 'discover' : parts[0] === 'trending' ? `trending_${parts[2]}` : parts[1]!;
};
const TRAKT_LISTS: Record<Kind, string[]> = {
  movie: ['/movies/watched/weekly', '/movies/played/weekly', '/movies/trending', '/movies/popular', '/movies/anticipated'],
  series: ['/shows/watched/weekly', '/shows/played/weekly', '/shows/trending', '/shows/popular', '/shows/anticipated'],
};

const suffix = (type: Kind) => (type === 'movie' ? 'movies' : 'series');

function slugify(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
}

/** A readable ID for a row created here, unique among the profile's catalogs of that type. */
function newId(name: string, kind: string, type: Kind, taken: Set<string>): string {
  const base = slugify(name) || kind;
  let id = `${base}_${suffix(type)}`;
  for (let n = 2; taken.has(`${type}:${id}`); n++) id = `${base}_${n}_${suffix(type)}`;
  return id;
}

/** Labelled choice between a few values. */
/** Choice between a few values; the highlight slides to the picked one with a spring. */
export function Segmented<V extends string>({ value, options, onChange }: { value: V; options: { value: V; label: string }[]; onChange: (v: V) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const [thumb, setThumb] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [ready, setReady] = useState(false);
  const index = options.findIndex((o) => o.value === value);
  useLayoutEffect(() => {
    const el = refs.current[index];
    setThumb(el ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null);
  }, [index, options.length]);
  useEffect(() => {
    if (thumb && !ready) requestAnimationFrame(() => setReady(true));
  }, [thumb, ready]);
  return (
    <div className="well relative inline-flex flex-wrap p-[3px] gap-0.5 rounded-[10px]">
      {thumb && (
        <span
          aria-hidden="true"
          className={`absolute left-0 top-0 rounded-[7px] bg-white dark:bg-gray-700 shadow-[0_1px_2px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.1)] ${ready ? 'spring' : ''}`}
          style={{ transform: `translate(${thumb.x}px, ${thumb.y}px)`, width: thumb.w, height: thumb.h }}
        />
      )}
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`relative h-7 px-3 rounded-[7px] text-[13px] font-medium transition-colors duration-300 ${
            value === o.value ? 'text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** An entry of the catalog picker: a predefined catalog, or a row of the profile (family "profile"). */
export interface PickerEntry { id: string; type: Kind; name: string; family: Family | 'profile' }

/** Searchable list of catalogs (predefined, and the profile's rows when given). */
export function BuiltinPicker({
  entries,
  selected,
  taken,
  takenLabel,
  showType = false,
  onPick,
}: {
  entries: PickerEntry[];
  selected?: string;
  taken: Set<string>;
  /** Shown on entries already used (default: "In profile"). */
  takenLabel?: string;
  /** Entries of both types: say which. */
  showType?: boolean;
  onPick: (e: PickerEntry) => void;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [family, setFamily] = useState<PickerEntry['family'] | ''>('');
  const families = (['profile', ...FAMILIES] as const).filter((f) => entries.some((e) => e.family === f));
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter(
    (e) => (!family || e.family === family) && words.every((w) => e.name.toLowerCase().includes(w) || e.id.includes(w)),
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input
          className={`${INPUT} pl-9`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t('editor.search')}
        />
      </div>
      <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1">
        {['' as const, ...families].map((f) => (
          <button
            key={f || 'all'}
            type="button"
            onClick={() => setFamily(f)}
            className={`${CHIP} h-7 px-3 text-xs ${
              family === f ? 'bg-accent-400 text-accent-50' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'
            }`}
          >
            {f ? t(`family.${f}`) : t('family.all')}
          </button>
        ))}
      </div>
      <ul className="max-h-56 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
        {shown.length === 0 && <li className="px-3 py-4 text-sm text-gray-400 text-center">{t('editor.no_results')}</li>}
        {shown.map((e) => {
          const isTaken = taken.has(keyOf(e)) && e.id !== selected;
          return (
            <li key={keyOf(e)}>
              <button
                type="button"
                disabled={isTaken}
                onClick={() => onPick(e)}
                className={`w-full text-left px-3 py-2.5 flex items-center gap-2 transition-colors disabled:opacity-40 ${
                  e.id === selected ? 'bg-accent-100 dark:bg-accent-400/15' : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'
                }`}
              >
                <span className="min-w-0 flex-1 text-sm font-medium text-gray-800 dark:text-gray-100 truncate">{e.name}</span>
                {isTaken ? (
                  <span className="text-[11px] text-gray-400 shrink-0">{takenLabel ?? t('editor.in_profile')}</span>
                ) : (
                  <span className="text-[11px] text-gray-400 shrink-0">
                    {showType ? `${t(`type.${e.type}`)} · ` : ''}
                    {t(`family.${e.family}`)}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

interface Form {
  kind: SourceKind;
  type: Kind;
  name: string;
  builtinId: string;
  tmdbPath: string;
  tmdbParams: [string, string][];
  maxItems: string;
  traktPath: string;
  traktParams: Record<string, string>;
  mdblistId: string;
  collectionIds: string;
  animeDays: string;
  service: string;
  addonUrl: string;
  addonCatalog: string;
  listItems: string[];
  members: string[];
  strategy: 'interleave' | 'sequential';
  shuffle: '' | 'daily' | 'weekly';
  /** "For you" rows: hours the row keeps the same titles. */
  refreshHours: string;
  hideUnreleased: boolean;
  dedupe: boolean;
  posterShape: 'poster' | 'landscape' | 'square';
  /** "For you" row: '' = For you, '1'…'5' = Because you watched, row N. */
  because: string;
}

function initialForm(def?: CatalogDef): Form {
  const s = (def?.source ?? { kind: 'builtin' }) as Record<string, unknown> & { kind: string };
  // A predefined MDBList row (mdblist_<list>_<type>, not in the picker's list) opens as the list it is.
  const mdb = s.kind === 'builtin' ? /^mdblist_(\d+)_(?:movies|series)$/.exec(def?.id ?? '') : null;
  const kind = mdb ? 'mdblist' : (SOURCE_KINDS as readonly string[]).includes(s.kind) ? (s.kind as SourceKind) : 'tmdb';
  const type = def?.type ?? 'movie';
  return {
    kind,
    type,
    name: def?.name ?? '',
    builtinId: kind === 'builtin' || mdb ? (def?.id ?? '') : '',
    tmdbPath: typeof s.path === 'string' && kind === 'tmdb' ? s.path : type === 'movie' ? '/discover/movie' : '/discover/tv',
    tmdbParams: kind === 'tmdb' && s.params && typeof s.params === 'object' ? Object.entries(s.params).map(([k, v]) => [k, String(v)]) : [],
    maxItems: typeof s.maxItems === 'number' ? String(s.maxItems) : '',
    traktPath: kind === 'trakt' && typeof s.path === 'string' ? s.path : '',
    traktParams: kind === 'trakt' && s.params && typeof s.params === 'object' ? Object.fromEntries(Object.entries(s.params).map(([k, v]) => [k, String(v)])) : {},
    mdblistId: mdb ? mdb[1]! : typeof s.listId === 'number' ? String(s.listId) : '',
    collectionIds: Array.isArray(s.ids) ? s.ids.join(', ') : '',
    animeDays: typeof s.days === 'number' ? String(s.days) : '7',
    service: typeof s.service === 'string' ? s.service : '',
    addonUrl: kind === 'addon' && typeof s.url === 'string' ? s.url : '',
    addonCatalog: kind === 'addon' && typeof s.catalog === 'string' ? s.catalog : '',
    listItems: kind === 'list' && Array.isArray(s.items) ? (s.items as string[]) : [],
    because: kind === 'foryou' && typeof s.because === 'number' ? String(s.because) : '',
    members: Array.isArray(s.members) ? (s.members as string[]) : [],
    strategy: s.strategy === 'sequential' ? 'sequential' : 'interleave',
    shuffle: def?.shuffle === 'daily' || def?.shuffle === 'weekly' ? def.shuffle : '',
    refreshHours: typeof def?.refreshHours === 'number' ? String(def.refreshHours) : '24',
    hideUnreleased: def?.hideUnreleased === true,
    dedupe: def?.dedupe === true,
    posterShape: def?.posterShape === 'landscape' || def?.posterShape === 'square' ? def.posterShape : 'poster',
  };
}

const positiveInt = (s: string) => (/^\d+$/.test(s.trim()) && Number(s) > 0 ? Number(s) : undefined);

/** The source as the profile stores it, or undefined while the form is incomplete. */
function buildSource(f: Form): CatalogDef['source'] | undefined {
  switch (f.kind) {
    case 'builtin':
      return f.builtinId ? { kind: 'builtin' } : undefined;
    case 'tmdb': {
      if (!f.tmdbPath.startsWith('/')) return undefined;
      const params = Object.fromEntries(f.tmdbParams.map(([k, v]) => [k.trim(), v.trim()]).filter(([k, v]) => k && v));
      const max = positiveInt(f.maxItems);
      return { kind: 'tmdb', path: f.tmdbPath.trim(), ...(Object.keys(params).length ? { params } : {}), ...(max ? { maxItems: max } : {}) };
    }
    case 'trakt': {
      if (!f.traktPath.startsWith('/')) return undefined;
      const params = Object.fromEntries(Object.entries(f.traktParams).filter(([, v]) => v.trim()));
      return { kind: 'trakt', path: f.traktPath.trim(), ...(Object.keys(params).length ? { params } : {}) };
    }
    case 'mdblist': {
      const id = positiveInt(f.mdblistId);
      return id ? { kind: 'mdblist', listId: id } : undefined;
    }
    case 'tmdb_collections': {
      const ids = f.collectionIds.split(/[\s,]+/).map(positiveInt);
      return ids.length && ids.every(Boolean) ? { kind: 'tmdb_collections', ids: ids as number[] } : undefined;
    }
    case 'anime_airing':
      return { kind: 'anime_airing', days: positiveInt(f.animeDays) ?? 7 };
    case 'chart':
      return f.service ? { kind: 'chart', service: f.service } : undefined;
    case 'addon':
      return /^https?:\/\/[^/]+/.test(f.addonUrl.trim()) && f.addonCatalog.trim()
        ? { kind: 'addon', url: f.addonUrl.trim(), catalog: f.addonCatalog.trim() }
        : undefined;
    case 'list':
      return f.listItems.length ? { kind: 'list', items: f.listItems } : undefined;
    case 'merged':
      return f.members.length ? { kind: 'merged', strategy: f.strategy, members: f.members } : undefined;
    case 'foryou':
      return f.because ? { kind: 'foryou', because: Number(f.because) } : { kind: 'foryou' };
  }
}

/** The list's IDs as text, one per line (Advanced): applied when the field is left. */
function ListText({ items, onChange }: { items: string[]; onChange: (items: string[]) => void }) {
  const { t } = useI18n();
  const joined = items.join('\n');
  const [text, setText] = useState(joined);
  const [focused, setFocused] = useState(false);
  return (
    <label>
      <span className={LABEL}>{t('list.ids')}</span>
      <textarea
        className={`${INPUT} h-40 py-2 font-mono text-xs`}
        value={focused ? text : joined}
        placeholder={'tt0111161\ntmdb:603'}
        onFocus={() => {
          setText(joined);
          setFocused(true);
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          setFocused(false);
          onChange(parseListText(text));
        }}
      />
    </label>
  );
}

export function RowEditor({
  slug,
  catalogs,
  builtins,
  editing,
  usedBy,
  onApply,
  onDelete,
  onClose,
  onEditMember,
}: {
  slug: string;
  /** The profile's catalogs as currently edited. */
  catalogs: CatalogDef[];
  builtins: Builtins | null;
  /** The row being edited; undefined for a new row. */
  editing?: CatalogDef;
  /** How many merged rows and collection folders use this row. */
  usedBy: number;
  onApply: (def: CatalogDef) => void;
  onDelete?: () => void;
  onClose: () => void;
  /** Opens the editor of a row a merged row is made of, above this one. */
  onEditMember?: (def: CatalogDef) => void;
}) {
  const { t } = useI18n();
  const [f, setF] = useState<Form>(() => initialForm(editing));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  // /discover/movie and /discover/tv get the guided form.
  const discover = /^\/discover\/(movie|tv)$/.test(f.tmdbPath.trim());
  const guided = guidedKeys(f.type, f.tmdbParams);

  const others = useMemo(() => catalogs.filter((c) => !editing || keyOf(c) !== keyOf(editing)), [catalogs, editing]);
  const taken = useMemo(() => new Set(others.map(keyOf)), [others]);
  const builtinsOfType = useMemo(() => builtins?.catalogs.filter((b) => b.type === f.type) ?? [], [builtins, f.type]);
  const builtinName = (id: string, type: Kind) => builtins?.catalogs.find((b) => b.id === id && b.type === type)?.name;
  const nameOf = (id: string) => others.find((c) => c.id === id && c.type === f.type)?.name || builtinName(id, f.type) || id;

  const source = buildSource(f);
  const forYou = f.kind === 'foryou' || (f.kind === 'builtin' && f.builtinId.startsWith('foryou_'));
  const id = editing?.id ?? (f.kind === 'builtin' ? f.builtinId : newId(f.name, f.kind, f.type, taken));
  const needsName = f.kind !== 'builtin';
  const def: CatalogDef | undefined =
    source && id && (!needsName || f.name.trim())
      ? {
          id,
          type: f.type,
          name: f.name.trim(),
          ...(editing?.home === false ? { home: false } : {}),
          source,
          ...(f.shuffle ? { shuffle: f.shuffle } : {}),
          ...(forYou && f.refreshHours !== '24' ? { refreshHours: Number(f.refreshHours) } : {}),
          ...(f.hideUnreleased ? { hideUnreleased: true } : {}),
          ...(f.dedupe ? { dedupe: true } : {}),
          ...(f.posterShape !== 'poster' ? { posterShape: f.posterShape } : {}),
        }
      : undefined;
  // The preview doesn't need a name: it uses a placeholder until one is typed.
  const previewDef = source && id ? { ...(def ?? { id, type: f.type, name: '', source }), name: f.name.trim() || id } : undefined;
  // The edited row keeps its place: what it leaves out (dedupe) depends on the rows above it.
  const draft = useMemo(() => {
    if (!previewDef) return undefined;
    const at = editing ? catalogs.findIndex((c) => keyOf(c) === keyOf(editing)) : -1;
    return at < 0 ? [...others, previewDef] : catalogs.map((c, i) => (i === at ? previewDef : c));
  }, [catalogs, editing, others, JSON.stringify(previewDef)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Catalogs of the addon whose manifest URL is typed (read by the server: no CORS), for the picker.
  const [addonInfo, setAddonInfo] = useState<{ url: string; name?: string; catalogs: AddonCatalog[]; error?: boolean }>();
  useEffect(() => {
    const url = f.addonUrl.trim();
    if (f.kind !== 'addon' || !/^https?:\/\/[^/]+/.test(url)) return;
    const timer = setTimeout(() => {
      api<{ name: string; catalogs: AddonCatalog[] }>(`/addon-catalogs?url=${encodeURIComponent(url)}`)
        .then((r) => setAddonInfo({ url, ...r }))
        .catch(() => setAddonInfo({ url, catalogs: [], error: true }));
    }, 400);
    return () => clearTimeout(timer);
  }, [f.kind, f.addonUrl]);
  const addonChoices = addonInfo?.url === f.addonUrl.trim() ? addonInfo.catalogs.filter((c) => c.type === f.type) : [];

  const changeType = (type: Kind) =>
    setF((x) => ({
      ...x,
      type,
      builtinId: '',
      members: [],
      listItems: [],
      tmdbPath: x.tmdbPath === '/discover/movie' || x.tmdbPath === '/discover/tv' ? (type === 'movie' ? '/discover/movie' : '/discover/tv') : x.tmdbPath,
    }));

  // An existing row keeps its type and ID (collections and merged rows refer to it by them) but may change source;
  // "predefined" stays possible only when its ID is a predefined catalog.
  // A predefined ID the picker doesn't list still counts: its name is then the ID.
  const editingBuiltin = editing ? (builtinName(editing.id, editing.type) ?? (editing.source.kind === 'builtin' ? editing.id : undefined)) : undefined;
  const kinds = SOURCE_KINDS.filter((k) => !(k === 'anime_airing' && f.type === 'movie') && !(editing && k === 'builtin' && !editingBuiltin));
  const pickKind = (k: SourceKind) =>
    setF((x) => ({
      ...x,
      kind: k,
      ...(editing && k === 'builtin' ? { builtinId: editing.id } : {}),
      // A predefined row has no name of its own: the new source starts from the predefined one.
      ...(k !== 'builtin' && !x.name.trim() && editingBuiltin ? { name: editingBuiltin } : {}),
    }));
  // "Customize": the predefined catalog's own source becomes an editable row of its kind (same ID and place);
  // "Back to predefined" undoes it.
  const presetKind = builtins?.catalogs.find((b) => b.id === f.builtinId && b.type === f.type)?.kind;
  const customizable = f.kind === 'builtin' && (SOURCE_KINDS as readonly string[]).includes(presetKind ?? '') && presetKind !== 'builtin';
  const [customizing, setCustomizing] = useState(false);
  const customize = () => {
    setCustomizing(true);
    api<{ name: string; source: CatalogDef['source'] }>(`/profiles/${slug}/builtins/${encodeURIComponent(f.builtinId)}`)
      .then(({ name, source: s }) => {
        const g = initialForm({ id: f.builtinId, type: f.type, name: '', source: s });
        setF((x) => ({
          ...x,
          kind: g.kind,
          name: x.name.trim() || name,
          tmdbPath: g.tmdbPath,
          tmdbParams: g.tmdbParams,
          maxItems: g.maxItems,
          traktPath: g.traktPath,
          traktParams: g.traktParams,
          collectionIds: g.collectionIds,
          animeDays: g.animeDays,
          service: g.service,
        }));
      })
      .catch(() => {})
      .finally(() => setCustomizing(false));
  };
  const restorable = Boolean(editing && f.kind !== 'builtin' && builtinName(editing.id, editing.type));
  const restore = () =>
    setF((x) => ({ ...x, kind: 'builtin', builtinId: editing!.id, name: x.name.trim() === builtinName(editing!.id, editing!.type) ? '' : x.name }));
  const memberDef = (id: string): CatalogDef | undefined =>
    others.find((c) => c.id === id && c.type === f.type) ??
    (builtinName(id, f.type) !== undefined ? { id, type: f.type, name: '', home: false, source: { kind: 'builtin' } } : undefined);

  /** Where a member's titles come from, in a few words: kind, and the addon's host or the TMDB path. */
  const memberDetail = (d?: CatalogDef) => {
    if (!d) return '';
    const s = d.source as Record<string, unknown>;
    const host = typeof s.url === 'string' ? (/^https?:\/\/([^/]+)/.exec(s.url)?.[1] ?? '') : '';
    const extra = d.source.kind === 'addon' ? host : d.source.kind === 'tmdb' || d.source.kind === 'trakt' ? String(s.path ?? '') : '';
    return [t(`kind.${d.source.kind}`), extra].filter(Boolean).join(' · ');
  };

  const memberChoices = others.filter((c) => c.type === f.type && !f.members.includes(c.id));
  const memberBuiltins = builtinsOfType.filter((b) => !f.members.includes(b.id) && !taken.has(keyOf(b)));

  const tmdbLists = TMDB_LISTS[f.type];
  const tmdbList = tmdbLists.includes(f.tmdbPath.trim()) ? f.tmdbPath.trim() : 'custom';
  const traktLists = TRAKT_LISTS[f.type];
  const traktList = traktLists.includes(f.traktPath.trim()) ? f.traktPath.trim() : 'custom';
  const hasAdvanced = Boolean(editing) || f.kind === 'tmdb' || f.kind === 'list';

  return (
    <Modal size="xl" onClose={onClose}>
      {({ close }) => (
        <>
          <header className="flex items-start gap-3 px-5 sm:px-6 pt-5 pb-3">
            <div className="flex-1 min-w-0 flex flex-col gap-2.5">
              <input
                aria-label={t('editor.name')}
                className="w-full bg-transparent font-display text-xl sm:text-2xl font-medium text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-600 border-b border-gray-200 dark:border-white/10 pb-1.5 transition-colors"
                value={f.name}
                maxLength={80}
                placeholder={(f.kind === 'builtin' && builtinName(f.builtinId, f.type)) || t('editor.name')}
                onChange={(e) => set('name', e.target.value)}
              />
              {/* What the row shows and where it comes from, side by side: the two choices that shape the rest. */}
              <div className="flex flex-wrap items-center gap-2">
                {editing ? (
                  <span className="well inline-flex items-center h-[34px] px-3 rounded-[10px] text-[13px] font-medium text-gray-500 dark:text-gray-400">{t(`type.${f.type}`)}</span>
                ) : (
                  <Segmented value={f.type} onChange={changeType} options={[{ value: 'movie', label: t('type.movie') }, { value: 'series', label: t('type.series') }]} />
                )}
                <Select aria-label={t('editor.source')} className={`${FIELD_CONTROL} !h-[34px]`} value={f.kind} onChange={(v) => pickKind(v as SourceKind)}>
                  {kinds.map((k) => <option key={k} value={k}>{t(`source.${k}`)}</option>)}
                </Select>
                {customizable && editing && (
                  <button type="button" className={`${BTN_ICON} !w-[34px] !h-[34px]`} disabled={customizing} onClick={customize} aria-label={t('editor.customize')} title={t('editor.customize')}>
                    <SlidersHorizontal size={16} />
                  </button>
                )}
                {restorable && (
                  <button type="button" className={`${BTN_ICON} !w-[34px] !h-[34px]`} onClick={restore} aria-label={t('editor.restore')} title={t('editor.restore')}>
                    <RotateCcw size={16} />
                  </button>
                )}
              </div>
            </div>
            <button type="button" onClick={close} aria-label={t('common.close')} className={`${BTN_GHOST} -mr-2`}>
              <X size={20} />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto px-5 sm:px-6 pb-5 flex flex-col gap-6">
            {draft && previewDef && (
              <PosterStrip slug={slug} type={previewDef.type} id={previewDef.id} version={0} draft={draft} eager delay={500} size="small" />
            )}
            {forYou && <ViewerPicker />}

            {f.kind !== 'builtin' && <FieldList title={t('editor.content')}>

              {f.kind === 'tmdb' && (
                <>
                  <Field label={t('editor.list')}>
                    <Select
                      className={FIELD_CONTROL}
                      value={tmdbList}
                      onChange={(v) => set('tmdbPath', v === 'custom' ? '' : v)}
                    >
                      {tmdbLists.map((p) => <option key={p} value={p}>{t(`tmdb_list.${listKey(p)}`)}</option>)}
                      <option value="custom">{t('editor.custom')}</option>
                    </Select>
                  </Field>
                  {tmdbList === 'custom' && (
                    <Field label={t('editor.tmdb_path')} stacked>
                      <input className={`${INPUT} font-mono`} list="tmdb-paths" value={f.tmdbPath} placeholder="/discover/movie" onChange={(e) => set('tmdbPath', e.target.value)} />
                      <datalist id="tmdb-paths">{TMDB_PATHS.map((p) => <option key={p} value={p} />)}</datalist>
                    </Field>
                  )}
                  {discover && <DiscoverBuilder slug={slug} type={f.type} params={f.tmdbParams} onChange={(p) => set('tmdbParams', p)} />}
                </>
              )}

              {f.kind === 'trakt' && (
                <>
                  <Field label={t('editor.list')}>
                    <Select className={FIELD_CONTROL} value={traktList} onChange={(v) => set('traktPath', v === 'custom' ? '' : v)}>
                      {traktLists.map((p) => <option key={p} value={p}>{t(`trakt_list.${p.split('/').slice(2).join('_')}`)}</option>)}
                      <option value="custom">{t('editor.custom')}</option>
                    </Select>
                  </Field>
                  {traktList === 'custom' && (
                    <Field label={t('editor.trakt_path')} stacked>
                      <input className={`${INPUT} font-mono`} value={f.traktPath} placeholder="/users/…/lists/…/items" onChange={(e) => set('traktPath', e.target.value)} />
                    </Field>
                  )}
                  {traktList !== 'custom' && <TraktFilters type={f.type} params={f.traktParams} onChange={(p) => set('traktParams', p)} />}
                </>
              )}

              {f.kind === 'mdblist' && (
                <Field label={t('editor.mdblist_id')}>
                  <input className={`${FIELD_CONTROL} w-32`} inputMode="numeric" value={f.mdblistId} onChange={(e) => set('mdblistId', e.target.value)} />
                </Field>
              )}

              {f.kind === 'tmdb_collections' && (
                <Field label={t('editor.collection_ids')} stacked>
                  <input className={`${INPUT} font-mono`} value={f.collectionIds} placeholder="556, 125574" onChange={(e) => set('collectionIds', e.target.value)} />
                </Field>
              )}

              {f.kind === 'foryou' && (
                <Field label={t('editor.foryou_row')}>
                  <Select className={FIELD_CONTROL} value={f.because} onChange={(v) => set('because', v)}>
                    <option value="">{t('source.foryou')}</option>
                    {[1, 2, 3, 4, 5].map((n) => <option key={n} value={String(n)}>{t('editor.because_n', { n })}</option>)}
                  </Select>
                </Field>
              )}

              {f.kind === 'anime_airing' && (
                <Field label={t('editor.days')}>
                  <input className={`${FIELD_CONTROL} w-20`} inputMode="numeric" value={f.animeDays} onChange={(e) => set('animeDays', e.target.value)} />
                </Field>
              )}

              {f.kind === 'chart' && (
                <Field label={t('editor.service')}>
                  <Select className={FIELD_CONTROL} value={f.service} onChange={(v) => set('service', v)}>
                    <option value="">—</option>
                    {builtins?.services.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  </Select>
                </Field>
              )}

              {f.kind === 'addon' && (
                <>
                  <Field label={t('editor.addon_url')} stacked>
                    <input className={`${INPUT} font-mono`} inputMode="url" value={f.addonUrl} placeholder="https://…/manifest.json" onChange={(e) => set('addonUrl', e.target.value)} />
                    {addonInfo?.url === f.addonUrl.trim() && (
                      <span className={`text-xs ${addonInfo.error ? 'text-red-500' : 'text-gray-400'}`}>{addonInfo.error ? t('editor.addon_error') : addonInfo.name}</span>
                    )}
                  </Field>
                  <Field label={t('editor.addon_catalog')}>
                    {addonChoices.length ? (
                      <Select className={FIELD_CONTROL} value={f.addonCatalog} onChange={(v) => set('addonCatalog', v)}>
                        <option value="">—</option>
                        {f.addonCatalog && !addonChoices.some((c) => c.id === f.addonCatalog) && <option value={f.addonCatalog}>{f.addonCatalog}</option>}
                        {addonChoices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </Select>
                    ) : (
                      <input className={`${FIELD_CONTROL} font-mono`} value={f.addonCatalog} onChange={(e) => set('addonCatalog', e.target.value)} />
                    )}
                  </Field>
                </>
              )}

              {f.kind === 'list' && (
                <Field label={t('list.titles')} stacked>
                  <ListEditor slug={slug} type={f.type} items={f.listItems} onChange={(v) => set('listItems', v)} />
                </Field>
              )}

              {f.kind === 'merged' && (
                <>
                  <Field label={t('editor.strategy')}>
                    <Segmented
                      value={f.strategy}
                      onChange={(v) => set('strategy', v)}
                      options={[{ value: 'interleave', label: t('editor.interleave') }, { value: 'sequential', label: t('editor.sequential') }]}
                    />
                  </Field>
                  <Field label={t('editor.members')} stacked>
                    {f.members.length > 0 && (
                      <ol className="flex flex-col divide-y divide-gray-100 dark:divide-white/[0.06]">
                        {f.members.map((m, i) => (
                          <li key={m} className="flex items-center gap-1 py-1.5">
                            <span className="w-5 shrink-0 text-xs tabular-nums text-gray-400">{i + 1}</span>
                            <span className="min-w-0 flex-1 flex flex-col">
                              <span className="text-sm text-gray-700 dark:text-gray-200 truncate">{nameOf(m)}</span>
                              <span className="text-xs text-gray-400 truncate">{memberDetail(memberDef(m))}</span>
                            </span>
                            {onEditMember && memberDef(m) && (
                              <button
                                type="button"
                                aria-label={t('common.edit')}
                                title={t('common.edit')}
                                onClick={() => onEditMember(memberDef(m)!)}
                                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
                              >
                                <Pencil size={16} />
                              </button>
                            )}
                            {[
                              { icon: ArrowUp, label: t('editor.up'), to: i - 1 },
                              { icon: ArrowDown, label: t('editor.down'), to: i + 1 },
                            ].map(({ icon: Icon, label, to }) => (
                              <button
                                key={label}
                                type="button"
                                aria-label={label}
                                disabled={to < 0 || to >= f.members.length}
                                onClick={() => {
                                  const next = [...f.members];
                                  [next[i], next[to]] = [next[to]!, next[i]!];
                                  set('members', next);
                                }}
                                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
                              >
                                <Icon size={16} />
                              </button>
                            ))}
                            <button
                              type="button"
                              aria-label={t('common.remove')}
                              onClick={() => set('members', f.members.filter((x) => x !== m))}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-red-500"
                            >
                              <X size={16} />
                            </button>
                          </li>
                        ))}
                      </ol>
                    )}
                    <Select className={FIELD_CONTROL} value="" onChange={(v) => v && set('members', [...f.members, v])}>
                      <option value="">{t('editor.add_member')}</option>
                      {memberChoices.length > 0 && (
                        <optgroup label={t('editor.profile_rows')}>
                          {memberChoices.map((c) => <option key={c.id} value={c.id}>{c.name || builtinName(c.id, c.type) || c.id}</option>)}
                        </optgroup>
                      )}
                      {memberBuiltins.length > 0 && (
                        <optgroup label={t('kind.builtin')}>
                          {memberBuiltins.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                        </optgroup>
                      )}
                    </Select>
                  </Field>
                </>
              )}
            </FieldList>}

            {!editing && f.kind === 'builtin' && (
              <BuiltinPicker entries={builtinsOfType} selected={f.builtinId} taken={taken} onPick={(e) => set('builtinId', e.id)} />
            )}

            <FieldList title={t('editor.options')}>
              {forYou && (
                <Field label={t('editor.foryou_refresh')} hint={t('editor.foryou_refresh_info')}>
                  <Select className={`${FIELD_CONTROL} w-44`} value={f.refreshHours} onChange={(v) => set('refreshHours', v)}>
                    <option value="6">{t('editor.every_hours', { n: 6 })}</option>
                    <option value="12">{t('editor.every_hours', { n: 12 })}</option>
                    <option value="24">{t('editor.daily')}</option>
                    <option value="72">{t('editor.every_days', { n: 3 })}</option>
                    <option value="168">{t('editor.weekly')}</option>
                  </Select>
                </Field>
              )}
              <Field label={t('editor.shuffle')}>
                <Segmented
                  value={f.shuffle}
                  onChange={(v) => set('shuffle', v)}
                  options={[{ value: '', label: t('editor.shuffle_off') }, { value: 'daily', label: t('editor.daily') }, { value: 'weekly', label: t('editor.weekly') }]}
                />
              </Field>
              <Field label={t('editor.poster_shape')}>
                <Segmented
                  value={f.posterShape}
                  onChange={(v) => set('posterShape', v)}
                  options={[
                    { value: 'poster', label: t('editor.shape_poster') },
                    { value: 'landscape', label: t('editor.shape_landscape') },
                    { value: 'square', label: t('editor.shape_square') },
                  ]}
                />
              </Field>
              <Field label={t('editor.hide_unreleased')}>
                <Toggle checked={f.hideUnreleased} onChange={(v) => set('hideUnreleased', v)} label={t('editor.hide_unreleased')} />
              </Field>
              {editing?.home !== false && (
                <Field label={t('editor.dedupe')} hint={t('editor.dedupe_hint')}>
                  <Toggle checked={f.dedupe} onChange={(v) => set('dedupe', v)} label={t('editor.dedupe')} />
                </Field>
              )}
            </FieldList>

            {hasAdvanced && (
              <div className={FIELD_LIST}>
                <Disclosure label={t('editor.advanced')}>
                  <div className="flex flex-col gap-4">
                    {editing && (
                      <div>
                        <span className={LABEL}>ID</span>
                        <span className="text-xs font-mono text-gray-500 dark:text-gray-400 break-all">{editing.id}</span>
                      </div>
                    )}
                    {f.kind === 'list' && <ListText items={f.listItems} onChange={(v) => set('listItems', v)} />}
                    {f.kind === 'tmdb' && (
                      <>
                        {tmdbList !== 'custom' && (
                          <div>
                            <span className={LABEL}>{t('editor.tmdb_path')}</span>
                            <span className="text-xs font-mono text-gray-500 dark:text-gray-400">{f.tmdbPath}</span>
                          </div>
                        )}
                        <div>
                          <span className={LABEL}>{t(discover ? 'discover.advanced' : 'editor.filters')}</span>
                          <div className="flex flex-col gap-2">
                            {f.tmdbParams.map(([k, v], i) => (discover && guided.has(k.trim()) ? null : (
                              <div key={i} className="flex gap-2">
                                <input
                                  className={`${INPUT} min-w-0 flex-1 px-3 font-mono`}
                                  list="tmdb-params"
                                  value={k}
                                  placeholder={t('editor.param')}
                                  onChange={(e) => set('tmdbParams', f.tmdbParams.map((p, j) => (j === i ? [e.target.value, p[1]] : p)))}
                                />
                                <input
                                  className={`${INPUT} min-w-0 flex-1 px-3 font-mono`}
                                  value={v}
                                  placeholder={t('editor.value')}
                                  onChange={(e) => set('tmdbParams', f.tmdbParams.map((p, j) => (j === i ? [p[0], e.target.value] : p)))}
                                />
                                <button
                                  type="button"
                                  aria-label={t('common.remove')}
                                  onClick={() => set('tmdbParams', f.tmdbParams.filter((_, j) => j !== i))}
                                  className="shrink-0 w-10 rounded-lg text-gray-400 hover:text-red-500 hover:bg-black/5 dark:hover:bg-white/5 flex items-center justify-center"
                                >
                                  <X size={18} />
                                </button>
                              </div>
                            )))}
                            <datalist id="tmdb-params">{TMDB_PARAMS.map((p) => <option key={p} value={p} />)}</datalist>
                            <div className="flex flex-wrap items-center gap-3">
                              <button type="button" className={`${BTN_SECONDARY} h-9`} onClick={() => set('tmdbParams', [...f.tmdbParams, ['', '']])}>
                                <Plus size={16} /> {t('editor.add_filter')}
                              </button>
                              <span className="text-xs text-gray-400 font-mono">$today-90d · $region</span>
                            </div>
                          </div>
                        </div>
                        <label className="max-w-40">
                          <span className={LABEL}>{t('editor.max_items')}</span>
                          <input className={INPUT} inputMode="numeric" value={f.maxItems} placeholder="—" onChange={(e) => set('maxItems', e.target.value)} />
                        </label>
                      </>
                    )}
                  </div>
                </Disclosure>
              </div>
            )}
          </div>

          <footer className="flex items-center gap-2 px-5 sm:px-6 py-4 border-t border-gray-200 dark:border-white/[0.07]">
            {onDelete && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setConfirmDelete((v) => !v)}
                  className="inline-flex items-center gap-2 h-10 px-3 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                >
                  <Trash2 size={16} /> <span className="hidden sm:inline">{t('common.delete')}</span>
                </button>
                <ConfirmPopover
                  open={confirmDelete}
                  message={usedBy === 0 ? t('editor.delete_confirm') : usedBy === 1 ? t('editor.delete_used_one') : t('editor.delete_used', { n: usedBy })}
                  confirmLabel={t('common.delete')}
                  onCancel={() => setConfirmDelete(false)}
                  onConfirm={() => {
                    onDelete();
                    close();
                  }}
                />
              </div>
            )}
            <div className="flex-1" />
            <button type="button" className={BTN_SECONDARY} onClick={close}>{t('common.cancel')}</button>
            <button
              type="button"
              className={BTN_PRIMARY}
              disabled={!def}
              onClick={() => {
                if (!def) return;
                onApply(def);
                close();
              }}
            >
              {editing ? t('common.apply') : t('common.add')}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
