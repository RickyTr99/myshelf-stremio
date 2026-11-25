// Home rows of the profile: order (drag), visibility, poster preview, new and edited rows. Changes stay local until
// "Save".
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, ChevronRight, GripVertical, Loader2, Pencil, Plus, RotateCcw } from 'lucide-react';
import { ApiError, api, type Builtins, type CatalogDef, type ProfileDetail, type Row } from '../api';
import { reasonText, useI18n } from '../i18n';
import { useProfiles } from '../profiles';
import { PosterStrip } from '../components/PosterStrip';
import { RowEditor, keyOf } from '../components/RowEditor';
import { Toggle } from '../components/Toggle';
import { blockReload } from '../update';
import { BTN_PRIMARY, BTN_SECONDARY, CARD, CHIP } from '../ui';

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

function RowCard({ def, row, fallbackName, slug, version, draft, onToggle, onEdit }: RowProps) {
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
          </div>
          <div className="flex items-center gap-1">
            <EditButton onClick={onEdit} />
            <Toggle checked onChange={onToggle} label={t('home.visible')} />
          </div>
        </div>
        {available ? <PosterStrip slug={slug} type={def.type} id={def.id} version={version} draft={draft} /> : null}
      </div>
    </li>
  );
}

function HiddenRow({ def, row, fallbackName, onToggle, onEdit }: Pick<RowProps, 'def' | 'row' | 'fallbackName' | 'onToggle' | 'onEdit'>) {
  const { t } = useI18n();
  return (
    <li className="flex items-center gap-2 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate">{def.name || row?.name || fallbackName || def.id}</p>
        <p className="text-xs text-gray-400 dark:text-gray-500 truncate">
          {t(`type.${def.type}`)} · {t(`kind.${row?.kind ?? def.source.kind}`)}
          {row && !row.available && row.reason ? ` · ${reasonText(t, row.reason)}` : ''}
        </p>
      </div>
      <EditButton onClick={onEdit} />
      <Toggle checked={false} onChange={onToggle} label={t('home.hidden')} />
    </li>
  );
}

export default function Home() {
  const { t } = useI18n();
  const { current, list, error: listError, reload: reloadList } = useProfiles();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [draft, setDraft] = useState<CatalogDef[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [builtins, setBuiltins] = useState<Builtins | null>(null);
  // Open row editor: the row as it was when opened, null for a new row (kept while the popup animates out).
  const [editor, setEditor] = useState<{ editing: CatalogDef | null } | null>(null);

  const load = useCallback(() => {
    if (!current) return;
    setLoadError(false);
    setConflict(false);
    setSaveError(null);
    api<ProfileDetail>(`/profiles/${current.slug}`)
      .then((d) => {
        setDetail(d);
        setDraft(d.profile.catalogs);
      })
      .catch(() => setLoadError(true));
  }, [current]);
  useEffect(load, [load]);

  // Names of predefined catalogs (rows without a name of their own) and the "new row" picker.
  useEffect(() => {
    if (!current) return;
    let live = true;
    api<Builtins>(`/profiles/${current.slug}/builtins`)
      .then((b) => live && setBuiltins(b))
      .catch(() => {
        /* names fall back to IDs; the picker shows an empty list */
      });
    return () => {
      live = false;
    };
  }, [current]);

  const dirty = useMemo(() => detail !== null && JSON.stringify(draft) !== JSON.stringify(detail.profile.catalogs), [draft, detail]);

  // Unsaved changes: ask before leaving the page, the editor or the tab; never auto-reload over them.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(t('home.leave'))) blocker.proceed();
      else blocker.reset();
    }
  }, [blocker, t]);
  useEffect(() => {
    blockReload('home', dirty);
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);
  useEffect(() => () => blockReload('home', false), []);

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

  const save = async () => {
    if (!detail || !current) return;
    setSaving(true);
    setSaveError(null);
    try {
      const r = await api<{ updatedAt: number; rows: Row[] }>(`/profiles/${current.slug}`, {
        method: 'PUT',
        body: { profile: { ...detail.profile, catalogs: draft }, updatedAt: detail.updatedAt },
      });
      setDetail({ ...detail, updatedAt: r.updatedAt, rows: r.rows, profile: { ...detail.profile, catalogs: draft } });
      reloadList();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setConflict(true);
      else setSaveError(e instanceof ApiError && e.status === 400 ? e.message : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  if (listError || loadError) {
    return (
      <div className="py-16 text-center">
        <p className="text-gray-500 dark:text-gray-400">{t('common.error')}</p>
        <button className={`${BTN_SECONDARY} mt-4`} onClick={listError ? reloadList : load}>{t('common.retry')}</button>
      </div>
    );
  }
  if (list && list.length === 0) {
    return (
      <div className="py-16 text-center">
        <p className="font-semibold text-gray-700 dark:text-gray-200">{t('home.no_profiles')}</p>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('home.no_profiles_hint')}</p>
      </div>
    );
  }
  if (!detail || !current) {
    return (
      <div className="py-16 flex justify-center text-gray-400">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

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
                slug={current.slug}
                version={detail.updatedAt}
                draft={editedDraft(c)}
                onToggle={(v) => toggle(keyOf(c), v)}
                onEdit={() => setEditor({ editing: c })}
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
              />
            ))}
          </ul>
        </details>
      )}

      {editor && (
        <RowEditor
          slug={current.slug}
          catalogs={draft}
          builtins={builtins}
          editing={editor.editing ?? undefined}
          usedBy={editor.editing ? usedBy(editor.editing) : 0}
          onApply={apply}
          onDelete={editor.editing ? () => remove(keyOf(editor.editing!)) : undefined}
          onClose={() => setEditor(null)}
        />
      )}

      {(dirty || conflict) && (
        <div className="fixed inset-x-0 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] sm:bottom-6 z-40 px-3 flex justify-center pointer-events-none">
          <div className={`${CARD} pointer-events-auto shadow-xl px-4 py-3 flex flex-wrap items-center gap-3 animate-slideUp max-w-full`}>
            {conflict ? (
              <>
                <span className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
                  <AlertTriangle size={16} /> {t('home.conflict')}
                </span>
                <button className={BTN_SECONDARY} onClick={load}>
                  <RotateCcw size={16} /> {t('common.reload')}
                </button>
              </>
            ) : (
              <>
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{saveError ?? t('home.unsaved')}</span>
                <button className={BTN_SECONDARY} disabled={saving} onClick={() => setDraft(detail.profile.catalogs)}>{t('common.cancel')}</button>
                <button className={BTN_PRIMARY} disabled={saving} onClick={save}>
                  {saving && <Loader2 size={16} className="animate-spin" />} {saving ? t('common.saving') : t('common.save')}
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
