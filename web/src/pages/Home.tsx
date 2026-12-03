// The profile's home: rows and collections in one list (order by dragging), visibility, poster preview, new and
// edited rows; a collection opens in a large panel. Changes stay local until "Save".
import { useEffect, useState } from 'react';
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ChevronDown, Eye, EyeOff, GripVertical, Layers, Pencil, Plus, RefreshCw, Rows3, X } from 'lucide-react';
import { Modal } from '../components/Modal';
import { Link } from 'react-router-dom';
import { api, type Builtins, type CatalogDef, type Collection, type Folder, type Kind, type Row, type RowStatus } from '../api';
import { ago } from '../time';
import { reasonText, useI18n } from '../i18n';
import { useProfileDraft } from '../draft';
import { peek, remember } from '../memo';
import { AiWorking } from '../components/ProfileChanged';
import { usePreviewViewer } from '../viewer';
import { PosterStrip } from '../components/PosterStrip';
import { InfoTip } from '../components/InfoTip';
import { RowEditor, Segmented, keyOf } from '../components/RowEditor';
import { CollectionCard, CollectionPanel } from '../components/CollectionPanel';
import { CollectionEditor } from '../components/CollectionEditors';
import { compose, decompose, itemId, withRowAtEnd, type HomeItem } from '../homeOrder';
import { BTN_GHOST, BTN_PRIMARY, H1 } from '../ui';

/** Saved definition without its place in the home: tells whether a row was edited since the last save. */
const sourceKey = (c?: CatalogDef) => {
  if (!c) return '';
  const { home: _home, ...rest } = c;
  return JSON.stringify(rest);
};

interface RowProps {
  def: CatalogDef;
  row?: Row;
  /** Name to show when the row has none (predefined catalogs). */
  fallbackName?: string;
  slug: string;
  version: number;
  /** Set when the row differs from the saved profile: previewed from the draft. */
  draft?: CatalogDef[];
  onToggle: (v: boolean) => void;
  onEdit: () => void;
  status?: RowStatus;
  refreshing?: boolean;
  onRefresh?: () => void;
  nonce?: number;
}

/** Last refresh problem: a dot, two words, and the source's message behind the "i". */
function Problem({ status }: { status?: RowStatus }) {
  const { t } = useI18n();
  const f = status?.failure;
  if (!f) return null;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[13px] ${f.stale ? 'text-amber-700 dark:text-amber-300' : 'text-red-600 dark:text-red-400'}`}>
      <span className={`w-[7px] h-[7px] rounded-full ${f.stale ? 'bg-amber-500' : 'bg-red-500'}`} />
      {t(f.stale ? 'status.stale' : 'status.failed')}
      <InfoTip label={t(f.stale ? 'status.stale' : 'status.failed')}>
        <span className="block break-words">{f.message}</span>
        <Link to="/status" className="mt-2 inline-block font-semibold text-accent-700 dark:text-accent-300">{t('nav.status')} →</Link>
      </InfoTip>
    </span>
  );
}

/** "Series · TMDB · 50 · 2 h ago" */
function meta(t: (k: string, v?: Record<string, string | number>) => string, lang: Parameters<typeof ago>[1], def: CatalogDef, row?: Row, status?: RowStatus): string {
  const parts = [t(`type.${def.type}`), t(`kind.${row?.kind ?? def.source.kind}`)];
  if (typeof def.shuffle === 'string') parts.push(t(`editor.${def.shuffle}`));
  if (def.dedupe === true) parts.push(t('editor.dedupe_short'));
  if (status?.lastGood) parts.push(String(status.lastGood.count), ago(status.lastGood.at, lang));
  return parts.join(' · ');
}

function RowCard({ def, row, fallbackName, slug, version, draft, onToggle, onEdit, status, refreshing, onRefresh, nonce, index }: RowProps & { index: number }) {
  const { t, lang } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: keyOf(def) });
  // An edited row is previewed as it is now; its saved state (and reason for being off) no longer applies.
  const available = draft ? true : (row?.available ?? false);
  const name = def.name || (draft ? fallbackName : row?.name) || fallbackName || def.id;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, animationDelay: `${Math.min(index, 8) * 45}ms` }}
      className={`key key-hover torch group rounded-2xl pl-3 pr-4 sm:pr-5 pt-4 pb-5 ${isDragging ? 'z-10 !shadow-[0_0_0_1px_var(--color-accent-400),0_24px_60px_rgba(0,0,0,0.5)]' : ''}`}
    >
      <div className="flex items-start gap-x-2">
        {/* Drag only from the handle: the rest of the row scrolls the page on touch screens. */}
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t('home.drag')}
          className="-ml-2 w-7 h-10 shrink-0 flex items-center justify-center text-gray-300 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-300 cursor-grab active:cursor-grabbing touch-none [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
        >
          <GripVertical size={18} />
        </button>
        <div className="min-w-0 flex-1 pt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <button type="button" onClick={onEdit} className="text-left font-display text-lg sm:text-xl font-medium text-gray-900 dark:text-white leading-snug break-words">
          {name}
        </button>
        <span className="font-mono text-[12px] text-gray-500 tabular-nums">{meta(t, lang, def, draft ? undefined : row, draft ? undefined : status)}</span>
        {draft && <span className="text-[13px] font-semibold text-accent-700 dark:text-accent-300">{t('home.edited')}</span>}
        {!available && row?.reason && (
          <span className="inline-flex items-center gap-1.5 text-[13px] text-amber-700 dark:text-amber-300">
            <span className="w-[7px] h-[7px] rounded-full bg-amber-500" /> {reasonText(t, row.reason)}
          </span>
        )}
        {!draft && available && <Problem status={status} />}
        </div>
        <div className="shrink-0 flex items-center -mr-2">
          {!draft && available && onRefresh && (
            <button type="button" onClick={onRefresh} disabled={refreshing} aria-label={t('home.refresh')} title={t('home.refresh')} className={BTN_GHOST}>
              <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} />
            </button>
          )}
          <button type="button" onClick={() => onToggle(false)} aria-label={t('home.hide')} title={t('home.hide')} className={BTN_GHOST}>
            <EyeOff size={17} />
          </button>
          <button type="button" onClick={onEdit} aria-label={t('common.edit')} title={t('common.edit')} className={BTN_GHOST}>
            <Pencil size={17} />
          </button>
        </div>
      </div>
      {available ? (
        <div className="mt-4">
          <PosterStrip slug={slug} type={def.type} id={def.id} version={version} draft={draft} nonce={nonce} />
        </div>
      ) : null}
    </li>
  );
}

function HiddenRow({ def, row, fallbackName, onToggle, onEdit, status }: Pick<RowProps, 'def' | 'row' | 'fallbackName' | 'onToggle' | 'onEdit' | 'status'>) {
  const { t, lang } = useI18n();
  const used = row?.usedIn ?? [];
  return (
    <li className="flex items-center gap-2 py-3 border-t border-gray-200 dark:border-white/[0.07]">
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-medium text-gray-700 dark:text-gray-200">
          <span className="truncate">{def.name || row?.name || fallbackName || def.id}</span>
          {used.length > 0 && (
            <InfoTip label={t('home.used_in', { x: '' })}>{t('home.used_in', { x: used.join(', ') })}</InfoTip>
          )}
        </p>
        <p className="text-[13px] text-gray-500 dark:text-gray-400 truncate">
          {meta(t, lang, def, row, status)}
          {row && !row.available && row.reason ? ` · ${reasonText(t, row.reason)}` : ''}
          {used.length === 0 ? ` · ${t('home.unused')}` : ''}
        </p>
      </div>
      <button type="button" onClick={onEdit} aria-label={t('common.edit')} title={t('common.edit')} className={BTN_GHOST}>
        <Pencil size={17} />
      </button>
      <button type="button" onClick={() => onToggle(true)} aria-label={t('home.show')} title={t('home.show')} className={BTN_GHOST}>
        <Eye size={17} />
      </button>
    </li>
  );
}

/** What the "+" creates: two large cards, a row or a collection. */
function NewChooser({ onClose, onRow, onCollection }: { onClose: () => void; onRow: () => void; onCollection: () => void }) {
  const { t } = useI18n();
  const choices = [
    { label: t('home.row'), Icon: Rows3, pick: onRow },
    { label: t('home.collection'), Icon: Layers, pick: onCollection },
  ];
  return (
    <Modal size="md" onClose={onClose}>
      {({ close }) => (
        <>
          <header className="flex items-center gap-3 px-5 sm:px-6 pt-5 pb-3">
            <h2 className="flex-1 font-display text-xl font-medium text-white">{t('home.new')}</h2>
            <button type="button" onClick={close} aria-label={t('common.close')} className={`${BTN_GHOST} -mr-2`}>
              <X size={20} />
            </button>
          </header>
          <div className="grid grid-cols-2 gap-3 px-5 sm:px-6 pb-6 pt-1">
            {choices.map(({ label, Icon, pick }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  onClose();
                  pick();
                }}
                className="key key-hover press rounded-2xl aspect-[4/3] flex flex-col items-center justify-center gap-3 text-white"
              >
                <span className="w-11 h-11 rounded-xl bg-accent-400/15 text-accent-300 flex items-center justify-center">
                  <Icon size={22} />
                </span>
                <span className="font-display text-lg font-medium">{label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

const healthMap = (list: RowStatus[] | undefined) => new Map((list ?? []).map((r) => [keyOf(r), r]));

export default function Home() {
  const { t, lang } = useI18n();
  const { slug, detail, draft: home, setDraft: setHome, dirty, ai, placeholder, saveBar } = useProfileDraft();
  const draft = home.catalogs;
  const [builtins, setBuiltins] = useState<Builtins | null>(() => (slug ? peek<Builtins>(`/profiles/${slug}/builtins`) ?? null : null));
  // Open row editors, innermost last: the row as it was when opened, null for a new row (kept while the popup animates out).
  const [editors, setEditors] = useState<{ editing: CatalogDef | null }[]>([]);
  const setEditor = (e: { editing: CatalogDef | null } | null) => setEditors(e ? [e] : []);
  // Health of each saved row (titles, last update, last failure) and rows being refreshed.
  const [health, setHealth] = useState<Map<string, RowStatus>>(() => healthMap(slug ? peek<RowStatus[]>(`/profiles/${slug}/rows/status`) : undefined));
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const [nonces, setNonces] = useState<Map<string, number>>(new Map());
  const [filter, setFilter] = useState<'all' | Kind>('all');
  // Collection open in the panel, and the "new collection" popup.
  const [panel, setPanel] = useState<string | null>(null);
  const [newCollection, setNewCollection] = useState(false);
  // "+": choose between a row and a collection.
  const [chooser, setChooser] = useState(false);
  const [covers, setCovers] = useState<Record<string, string>>(() => (slug ? peek<{ covers: Record<string, string> }>(`/profiles/${slug}/covers`)?.covers : undefined) ?? {});
  const updatedAt = detail?.updatedAt;

  // Covers of saved folders. They are drawn in the background after a change: ask again while some are missing.
  useEffect(() => {
    if (!slug || updatedAt === undefined) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchCovers = (attempt: number) =>
      api<{ covers: Record<string, string>; pending: boolean }>(`/profiles/${slug}/covers`)
        .then((r) => {
          if (!live) return;
          remember(`/profiles/${slug}/covers`, r);
          setCovers(r.covers);
          if (r.pending && attempt < 6) timer = setTimeout(() => fetchCovers(attempt + 1), 5000);
        })
        .catch(() => {
          /* tiles show the title */
        });
    fetchCovers(0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [slug, updatedAt]);

  useEffect(() => {
    if (!slug) return;
    let live = true;
    api<RowStatus[]>(`/profiles/${slug}/rows/status`)
      .then((list) => {
        remember(`/profiles/${slug}/rows/status`, list);
        if (live) setHealth(healthMap(list));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [slug, updatedAt]);

  // "For you" rows: new picks for the Nuvio profile the previews show.
  const viewer = usePreviewViewer();
  const refresh = async (c: CatalogDef) => {
    const k = keyOf(c);
    setRefreshing((s) => new Set(s).add(k));
    try {
      const r = await api<Omit<RowStatus, 'type' | 'id'>>(`/profiles/${slug}/rows/${c.type}/${encodeURIComponent(c.id)}/refresh`, { method: 'POST', body: viewer ? { viewer } : {} });
      setHealth((h) => new Map(h).set(k, { type: c.type, id: c.id, ...r }));
      setNonces((n) => new Map(n).set(k, (n.get(k) ?? 0) + 1));
    } catch {
      /* the row keeps its state; the status page shows the source error */
    } finally {
      setRefreshing((s) => {
        const next = new Set(s);
        next.delete(k);
        return next;
      });
    }
  };

  // Names of predefined catalogs (rows without a name of their own) and the "new row" picker.
  useEffect(() => {
    if (!slug) return;
    let live = true;
    api<Builtins>(`/profiles/${slug}/builtins`)
      .then((b) => {
        remember(`/profiles/${slug}/builtins`, b);
        if (live) setBuiltins(b);
      })
      .catch(() => {
        /* names fall back to IDs; the picker shows an empty list */
      });
    return () => {
      live = false;
    };
  }, [slug]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  /** Changes to the list and to the rows together: the collections' places follow the rows around them. */
  const change = (f: (items: HomeItem[], catalogs: CatalogDef[]) => { items: HomeItem[]; catalogs: CatalogDef[] }) =>
    setHome((h) => {
      const next = f(compose(h), h.catalogs);
      return decompose(next.items, next.catalogs, h.collections);
    });
  const setCollections = (f: (c: Collection[]) => Collection[]) => setHome((h) => ({ ...h, collections: f(h.collections) }));

  // A collection dragged below a row is no longer pinned to the top.
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setHome((h) => {
      const items = compose(h);
      const from = items.findIndex((it) => itemId(it) === active.id);
      const to = items.findIndex((it) => itemId(it) === over.id);
      if (from < 0 || to < 0) return h;
      const moved = arrayMove(items, from, to);
      const it = moved[to]!;
      const unpin = it.kind === 'collection' && moved.slice(0, to).some((x) => x.kind === 'row');
      const collections = unpin ? h.collections.map((c) => (c.id === it.id ? { ...c, pinToTop: false } : c)) : h.collections;
      return decompose(moved, h.catalogs, collections);
    });
  };

  // Hiding keeps the catalog where it is in the profile; showing it again puts it after the last row of the home.
  const toggle = (key: string, on: boolean) =>
    change((items, d) => {
      const i = d.findIndex((c) => keyOf(c) === key);
      if (i < 0) return { items, catalogs: d };
      const { home: _home, ...rest } = d[i]!;
      if (!on) return { items: items.filter((it) => !(it.kind === 'row' && it.key === key)), catalogs: d.map((c, j) => (j === i ? { ...rest, home: false } : c)) };
      const others = d.filter((_, j) => j !== i);
      const lastShown = others.findLastIndex((c) => c.home !== false);
      return { items: withRowAtEnd(items, key), catalogs: [...others.slice(0, lastShown + 1), rest as CatalogDef, ...others.slice(lastShown + 1)] };
    });

  // A new row goes after the last row of the home; an edited one stays where it is.
  const apply = (editing: CatalogDef | null, def: CatalogDef) =>
    change((items, d) => {
      const i = editing ? d.findIndex((c) => keyOf(c) === keyOf(editing)) : -1;
      if (i >= 0) return { items, catalogs: d.map((c, j) => (j === i ? def : c)) };
      const lastShown = d.findLastIndex((c) => c.home !== false);
      return {
        items: def.home === false ? items : withRowAtEnd(items, keyOf(def)),
        catalogs: [...d.slice(0, lastShown + 1), def, ...d.slice(lastShown + 1)],
      };
    });

  const remove = (key: string) =>
    change((items, d) => ({ items: items.filter((it) => !(it.kind === 'row' && it.key === key)), catalogs: d.filter((c) => keyOf(c) !== key) }));

  // A new collection goes at the end of the home and opens, to add its folders.
  const addCollection = (col: Collection) => {
    setCollections((d) => [...d, col]);
    setPanel(col.id);
  };

  /** Merged rows and collection folders that use a row. */
  const usedBy = (def: CatalogDef) => {
    const merged = draft.filter((c) => c.type === def.type && Array.isArray(c.source.members) && (c.source.members as string[]).includes(def.id)).length;
    const folders = home.collections
      .flatMap((col) => col.folders ?? [])
      .filter((f) => f.catalogSources?.some((s) => s.type === def.type && s.catalogId === def.id)).length;
    return merged + folders;
  };

  // Nothing remembered yet: the page's title at once, the wait below it.
  if (placeholder || !detail || !slug) return (
    <div className="flex flex-col">
      <h1 className={H1}>{t('home.title')}</h1>
      {placeholder}
    </div>
  );

  const rows = new Map(detail.rows.map((r) => [keyOf(r), r]));
  const saved = new Map(detail.profile.catalogs.map((c) => [keyOf(c), c]));
  const builtinName = new Map(builtins?.catalogs.map((b) => [keyOf(b), b.name]));
  const editedDraft = (c: CatalogDef) => (sourceKey(c) !== sourceKey(saved.get(keyOf(c))) ? draft : undefined);
  const shown = draft.filter((c) => c.home !== false);
  const hidden = draft.filter((c) => c.home === false);
  const byKey = new Map(draft.map((c) => [keyOf(c), c]));
  const byId = new Map(home.collections.map((c) => [c.id, c]));

  const byType = (c: CatalogDef) => filter === 'all' || c.type === filter;
  // Collections have no type: shown with "All" only.
  const list = compose(home).filter((it) => (it.kind === 'row' ? byType(byKey.get(it.key)!) : filter === 'all'));

  // A cover drawn for the saved folder no longer matches once its title, shape or catalogs change.
  const savedFolders = new Map((detail.profile.collections ?? []).flatMap((c) => c.folders).map((f) => [f.id, JSON.stringify(f)]));
  const coverOf = (f: Folder) => (savedFolders.get(f.id) === JSON.stringify(f) ? covers[f.id] : undefined);
  const coversFor = (col: Collection) => Object.fromEntries(col.folders.flatMap((f) => (coverOf(f) ? [[f.id, coverOf(f)!]] : [])));
  const sync = detail.collectionsSync;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-4">
        <div className="min-w-0">
          <h1 className={`${H1} flex flex-wrap items-baseline gap-x-3`}>
            {t('home.title')}
            <span className="font-sans text-sm font-medium tracking-normal text-gray-500 dark:text-gray-400">
              {t('home.count', { n: shown.length })}
              {home.collections.length > 0 ? ` · ${t('home.count_collections', { n: home.collections.length })}` : ''}
            </span>
          </h1>
          {/* Nuvio keeps its own copy of the collections: say when it is out of date. */}
          {home.collections.length > 0 &&
            (sync?.current ? (
              <p className="mt-2 flex items-center gap-2 text-[13px] text-gray-400">
                <span className="w-[7px] h-[7px] rounded-full bg-emerald-500" />
                {t('collections.sync_ok')}
                <InfoTip label={t('collections.sync_ok')}>{t('collections.synced', { x: ago(sync.at, lang) })}</InfoTip>
              </p>
            ) : (
              <p className="mt-2 flex items-center gap-2 text-[13px] text-amber-300">
                <span className="w-[7px] h-[7px] rounded-full bg-amber-500" />
                <Link to="/install" className="hover:underline underline-offset-2">{t('collections.sync_old')}</Link>
                <InfoTip label={t('collections.sync_old')}>{sync ? t('collections.outdated', { x: ago(sync.at, lang) }) : t('collections.never_synced')}</InfoTip>
              </p>
            ))}
          <AiWorking ai={ai} dirty={dirty} />
        </div>
        <div className="w-full sm:w-auto sm:ml-auto flex items-center justify-between gap-2.5">
          <Segmented
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('home.all') },
              { value: 'movie', label: t('type.movie') },
              { value: 'series', label: t('type.series') },
            ]}
          />
          <div className="flex items-center">
            <button className={BTN_PRIMARY} onClick={() => setChooser(true)} aria-label={t('home.new')} title={t('home.new')}>
              <Plus size={18} strokeWidth={2.4} /> <span className="hidden sm:inline">{t('home.new')}</span>
            </button>
          </div>
        </div>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={list.map(itemId)} strategy={verticalListSortingStrategy}>
          <ul className="mt-6 stagger flex flex-col gap-3">
            {list.map((it, i) => {
              if (it.kind === 'collection') {
                const col = byId.get(it.id)!;
                return <CollectionCard key={itemId(it)} index={i} col={col} covers={coversFor(col)} onOpen={() => setPanel(col.id)} />;
              }
              const c = byKey.get(it.key)!;
              return (
              <RowCard
                key={keyOf(c)}
                index={i}
                def={c}
                row={rows.get(keyOf(c))}
                fallbackName={builtinName.get(keyOf(c))}
                slug={slug}
                version={detail.updatedAt}
                draft={editedDraft(c)}
                onToggle={(v) => toggle(keyOf(c), v)}
                onEdit={() => setEditor({ editing: c })}
                status={health.get(keyOf(c))}
                refreshing={refreshing.has(keyOf(c))}
                onRefresh={() => void refresh(c)}
                nonce={nonces.get(keyOf(c))}
              />
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>

      {hidden.filter(byType).length > 0 && (
        <details className="group border-t border-gray-200 dark:border-white/[0.07]">
          <summary className="flex items-center justify-between gap-2 py-5 cursor-pointer select-none list-none text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white transition-colors [&::-webkit-details-marker]:hidden">
            {t('home.hidden_count', { n: hidden.filter(byType).length })}
            <ChevronDown size={18} className="transition-transform duration-300 group-open:rotate-180" />
          </summary>
          <ul className="pb-2 animate-fadeIn">
            {hidden.filter(byType).map((c) => (
              <HiddenRow
                key={keyOf(c)}
                def={c}
                row={rows.get(keyOf(c))}
                fallbackName={builtinName.get(keyOf(c))}
                onToggle={(v) => toggle(keyOf(c), v)}
                onEdit={() => setEditor({ editing: c })}
                status={health.get(keyOf(c))}
              />
            ))}
          </ul>
        </details>
      )}

      {editors.map((editor, level) => (
        <RowEditor
          key={level}
          slug={slug}
          catalogs={draft}
          builtins={builtins}
          editing={editor.editing ?? undefined}
          usedBy={editor.editing ? usedBy(editor.editing) : 0}
          onApply={(def) => apply(editor.editing, def)}
          onDelete={editor.editing && draft.some((c) => keyOf(c) === keyOf(editor.editing!)) ? () => remove(keyOf(editor.editing!)) : undefined}
          onClose={() => setEditors((e) => e.slice(0, level))}
          onEditMember={(def) => setEditors((e) => [...e.slice(0, level + 1), { editing: def }])}
        />
      ))}

      {panel && (
        <CollectionPanel
          slug={slug}
          id={panel}
          collections={home.collections}
          setCollections={setCollections}
          covers={coversFor(byId.get(panel) ?? { id: '', title: '', folders: [] })}
          catalogs={detail.profile.catalogs}
          builtins={builtins}
          onClose={() => setPanel(null)}
        />
      )}
      {chooser && (
        <NewChooser
          onClose={() => setChooser(false)}
          onRow={() => setEditor({ editing: null })}
          onCollection={() => setNewCollection(true)}
        />
      )}
      {newCollection && <CollectionEditor onApply={addCollection} onClose={() => setNewCollection(false)} />}

      {saveBar}
    </div>
  );
}
