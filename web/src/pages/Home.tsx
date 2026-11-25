// Home rows of the profile: order (drag), visibility, poster preview, new and edited rows. Changes stay local until
// "Save".
import { useEffect, useState } from 'react';
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, ChevronRight, GripVertical, Pencil, Plus, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, type Builtins, type CatalogDef, type Row, type RowStatus } from '../api';
import { ago } from '../time';
import { reasonText, useI18n } from '../i18n';
import { useProfileDraft } from '../draft';
import { PosterStrip } from '../components/PosterStrip';
import { RowEditor, keyOf } from '../components/RowEditor';
import { Toggle } from '../components/Toggle';
import { BTN_PRIMARY, CARD, CHIP } from '../ui';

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

/** "50 titles · updated 2 h ago", and what went wrong in the last refresh. */
function Health({ status }: { status?: RowStatus }) {
  const { t, lang } = useI18n();
  if (!status || (!status.lastGood && !status.failure)) return null;
  const f = status.failure;
  return (
    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
      {status.lastGood && <span>{t('home.health', { n: status.lastGood.count, x: ago(status.lastGood.at, lang) })}</span>}
      {f && (
        <Link
          to="/status"
          title={f.message}
          className={`${CHIP} gap-1 ${f.stale ? 'bg-amber-100 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300' : 'bg-red-100 dark:bg-red-400/15 text-red-700 dark:text-red-300'}`}
        >
          <AlertTriangle size={11} /> {t(f.stale ? 'status.stale' : 'status.failed')}
        </Link>
      )}
    </p>
  );
}

function RefreshButton({ busy, onClick }: { busy?: boolean; onClick?: () => void }) {
  const { t } = useI18n();
  if (!onClick) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-label={t('home.refresh')}
      title={t('home.refresh')}
      className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-60"
    >
      <RefreshCw size={16} className={busy ? 'animate-spin' : ''} />
    </button>
  );
}

function EditButton({ onClick }: { onClick: () => void }) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={t('common.edit')}
      title={t('common.edit')}
      className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5"
    >
      <Pencil size={17} />
    </button>
  );
}

function RowCard({ def, row, fallbackName, slug, version, draft, onToggle, onEdit, status, refreshing, onRefresh, nonce }: RowProps) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: keyOf(def) });
  // An edited row is previewed as it is now; its saved state (and reason for being off) no longer applies.
  const available = draft ? true : (row?.available ?? false);
  const name = def.name || (draft ? fallbackName : row?.name) || fallbackName || def.id;

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`${CARD} relative p-3 sm:p-4 flex gap-2 sm:gap-3 ${isDragging ? 'z-10 shadow-xl ring-2 ring-accent-600/40' : ''}`}
    >
      {/* Drag only from the handle: the rest of the card scrolls the page on touch screens. */}
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={t('home.drag')}
        className="shrink-0 -ml-1 w-7 flex items-start pt-0.5 justify-center text-gray-300 dark:text-gray-600 hover:text-gray-500 cursor-grab active:cursor-grabbing touch-none"
      >
        <GripVertical size={20} />
      </button>

      <div className="min-w-0 flex-1 flex flex-col gap-2.5">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <button type="button" onClick={onEdit} className="text-left font-semibold text-gray-800 dark:text-gray-100 leading-snug break-words hover:underline decoration-gray-300 underline-offset-2">
              {name}
            </button>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <span className={`${CHIP} bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300`}>{t(`type.${def.type}`)}</span>
              <span className={`${CHIP} bg-accent-100 dark:bg-accent-400/20 text-accent-700 dark:text-accent-300`}>{t(`kind.${row?.kind ?? def.source.kind}`)}</span>
              {typeof def.shuffle === 'string' && <span className={`${CHIP} bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300`}>{t(`editor.${def.shuffle}`)}</span>}
              {draft && <span className={`${CHIP} bg-sky-100 dark:bg-sky-400/15 text-sky-800 dark:text-sky-300`}>{t('home.edited')}</span>}
              {!available && row?.reason && (
                <span className={`${CHIP} bg-amber-100 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300 gap-1`}>
                  <AlertTriangle size={11} /> {reasonText(t, row.reason)}
                </span>
              )}
            </div>
            {!draft && available && <Health status={status} />}
          </div>
          <div className="flex items-center gap-1">
            {!draft && available && <RefreshButton busy={refreshing} onClick={onRefresh} />}
            <EditButton onClick={onEdit} />
            <Toggle checked onChange={onToggle} label={t('home.visible')} />
          </div>
        </div>
        {available ? <PosterStrip slug={slug} type={def.type} id={def.id} version={version} draft={draft} nonce={nonce} /> : null}
      </div>
    </li>
  );
}

function HiddenRow({ def, row, fallbackName, onToggle, onEdit, status }: Pick<RowProps, 'def' | 'row' | 'fallbackName' | 'onToggle' | 'onEdit' | 'status'>) {
  const { t, lang } = useI18n();
  const used = row?.usedIn ?? [];
  const f = status?.failure;
  return (
    <li className="flex items-center gap-2 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate">{def.name || row?.name || fallbackName || def.id}</p>
        <p className="text-xs text-gray-400 dark:text-gray-500 truncate">
          {t(`type.${def.type}`)} · {t(`kind.${row?.kind ?? def.source.kind}`)}
          {row && !row.available && row.reason ? ` · ${reasonText(t, row.reason)}` : ''}
          {status?.lastGood ? ` · ${t('home.health', { n: status.lastGood.count, x: ago(status.lastGood.at, lang) })}` : ''}
        </p>
        <p className={`text-xs truncate ${used.length ? 'text-gray-500 dark:text-gray-400' : 'text-gray-400 dark:text-gray-500 italic'}`} title={used.join('\n')}>
          {f && <span className={f.stale ? 'text-amber-700 dark:text-amber-400' : 'text-red-600 dark:text-red-400'}>{t(f.stale ? 'status.stale' : 'status.failed')} · </span>}
          {used.length ? t('home.used_in', { x: used.slice(0, 2).join(', ') + (used.length > 2 ? ` +${used.length - 2}` : '') }) : t('home.unused')}
        </p>
      </div>
      <EditButton onClick={onEdit} />
      <Toggle checked={false} onChange={onToggle} label={t('home.hidden')} />
    </li>
  );
}

export default function Home() {
  const { t } = useI18n();
  const { slug, detail, draft, setDraft, placeholder, saveBar } = useProfileDraft('catalogs');
  const [builtins, setBuiltins] = useState<Builtins | null>(null);
  // Open row editor: the row as it was when opened, null for a new row (kept while the popup animates out).
  const [editor, setEditor] = useState<{ editing: CatalogDef | null } | null>(null);
  // Health of each saved row (titles, last update, last failure) and rows being refreshed.
  const [health, setHealth] = useState<Map<string, RowStatus>>(new Map());
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const [nonces, setNonces] = useState<Map<string, number>>(new Map());
  const updatedAt = detail?.updatedAt;

  useEffect(() => {
    if (!slug) return;
    let live = true;
    api<RowStatus[]>(`/profiles/${slug}/rows/status`)
      .then((list) => live && setHealth(new Map(list.map((r) => [keyOf(r), r]))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [slug, updatedAt]);

  const refresh = async (c: CatalogDef) => {
    const k = keyOf(c);
    setRefreshing((s) => new Set(s).add(k));
    try {
      const r = await api<Omit<RowStatus, 'type' | 'id'>>(`/profiles/${slug}/rows/${c.type}/${encodeURIComponent(c.id)}/refresh`, { method: 'POST' });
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
      .then((b) => live && setBuiltins(b))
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
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setDraft((d) => {
      const from = d.findIndex((c) => keyOf(c) === active.id);
      const to = d.findIndex((c) => keyOf(c) === over.id);
      return from < 0 || to < 0 ? d : arrayMove(d, from, to);
    });
  };

  // Hiding keeps the catalog where it is in the profile; showing it again puts it at the end of the home.
  const toggle = (key: string, on: boolean) =>
    setDraft((d) => {
      const i = d.findIndex((c) => keyOf(c) === key);
      if (i < 0) return d;
      const { home: _home, ...rest } = d[i]!;
      if (!on) return d.map((c, j) => (j === i ? { ...rest, home: false } : c));
      const others = d.filter((_, j) => j !== i);
      const lastShown = others.findLastIndex((c) => c.home !== false);
      return [...others.slice(0, lastShown + 1), rest as CatalogDef, ...others.slice(lastShown + 1)];
    });

  // A new row goes at the end of the home; an edited one stays where it is.
  const apply = (def: CatalogDef) =>
    setDraft((d) => {
      const i = editor?.editing ? d.findIndex((c) => keyOf(c) === keyOf(editor.editing!)) : -1;
      if (i >= 0) return d.map((c, j) => (j === i ? def : c));
      const lastShown = d.findLastIndex((c) => c.home !== false);
      return [...d.slice(0, lastShown + 1), def, ...d.slice(lastShown + 1)];
    });

  const remove = (key: string) => setDraft((d) => d.filter((c) => keyOf(c) !== key));

  /** Merged rows and collection folders that use a row. */
  const usedBy = (def: CatalogDef) => {
    const merged = draft.filter((c) => c.type === def.type && Array.isArray(c.source.members) && (c.source.members as string[]).includes(def.id)).length;
    type Folder = { catalogSources?: { type: string; catalogId: string }[] };
    const collections = (detail?.profile.collections ?? []) as { folders?: Folder[] }[];
    const folders = collections
      .flatMap((col) => col.folders ?? [])
      .filter((f) => f.catalogSources?.some((s) => s.type === def.type && s.catalogId === def.id)).length;
    return merged + folders;
  };

  if (placeholder || !detail || !slug) return placeholder;

  const rows = new Map(detail.rows.map((r) => [keyOf(r), r]));
  const saved = new Map(detail.profile.catalogs.map((c) => [keyOf(c), c]));
  const builtinName = new Map(builtins?.catalogs.map((b) => [keyOf(b), b.name]));
  const editedDraft = (c: CatalogDef) => (sourceKey(c) !== sourceKey(saved.get(keyOf(c))) ? draft : undefined);
  const shown = draft.filter((c) => c.home !== false);
  const hidden = draft.filter((c) => c.home === false);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-bold tracking-tight text-gray-800 dark:text-white">{t('home.title')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('home.summary', { shown: shown.length, hidden: hidden.length })}</p>
        </div>
        <button className={BTN_PRIMARY} onClick={() => setEditor({ editing: null })}>
          <Plus size={18} /> <span className="hidden sm:inline">{t('home.new_row')}</span>
        </button>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={shown.map(keyOf)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-2.5">
            {shown.map((c) => (
              <RowCard
                key={keyOf(c)}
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
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      {hidden.length > 0 && (
        <details className={`${CARD} group overflow-hidden`}>
          <summary className="flex items-center gap-2 px-4 py-3 cursor-pointer select-none list-none font-semibold text-gray-700 dark:text-gray-200 [&::-webkit-details-marker]:hidden">
            <ChevronRight size={18} className="transition-transform group-open:rotate-90 text-gray-400" />
            {t('home.hidden_rows')}
            <span className="text-sm font-normal text-gray-400">{hidden.length}</span>
          </summary>
          <ul className="divide-y divide-gray-100 dark:divide-gray-800 border-t border-gray-100 dark:border-gray-800">
            {hidden.map((c) => (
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

      {editor && (
        <RowEditor
          slug={slug}
          catalogs={draft}
          builtins={builtins}
          editing={editor.editing ?? undefined}
          usedBy={editor.editing ? usedBy(editor.editing) : 0}
          onApply={apply}
          onDelete={editor.editing ? () => remove(keyOf(editor.editing!)) : undefined}
          onClose={() => setEditor(null)}
        />
      )}

      {saveBar}
    </div>
  );
}
