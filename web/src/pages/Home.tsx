// Home rows of the profile: order (drag), visibility, poster preview. Changes stay local until "Save".
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useBlocker } from 'react-router-dom';
import {
  DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, ChevronRight, GripVertical, Loader2, RotateCcw } from 'lucide-react';
import { ApiError, api, type CatalogDef, type ProfileDetail, type Row } from '../api';
import { useI18n, type T } from '../i18n';
import { useProfiles } from '../profiles';
import { PosterStrip } from '../components/PosterStrip';
import { Toggle } from '../components/Toggle';
import { blockReload } from '../update';
import { BTN_PRIMARY, BTN_SECONDARY, CARD, CHIP } from '../ui';

const keyOf = (c: { type: string; id: string }) => `${c.type}:${c.id}`;

function reasonText(t: T, reason: string): string {
  const m = /^(\w+) missing$/.exec(reason);
  return m ? t('reason.missing', { x: m[1]! }) : t(`reason.${reason}`);
}

function RowCard({ def, row, slug, version, onToggle }: { def: CatalogDef; row?: Row; slug: string; version: number; onToggle: (v: boolean) => void }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: keyOf(def) });
  const available = row?.available ?? false;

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
            <p className="font-semibold text-gray-800 dark:text-gray-100 leading-snug break-words">{row?.name || def.name || def.id}</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              <span className={`${CHIP} bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300`}>{t(`type.${def.type}`)}</span>
              <span className={`${CHIP} bg-accent-100 dark:bg-accent-400/20 text-accent-700 dark:text-accent-300`}>{t(`kind.${row?.kind ?? def.source.kind}`)}</span>
              {!available && row?.reason && (
                <span className={`${CHIP} bg-amber-100 dark:bg-amber-400/15 text-amber-800 dark:text-amber-300 gap-1`}>
                  <AlertTriangle size={11} /> {reasonText(t, row.reason)}
                </span>
              )}
            </div>
          </div>
          <Toggle checked onChange={onToggle} label={t('home.visible')} />
        </div>
        {available ? <PosterStrip slug={slug} type={def.type} id={def.id} version={version} /> : null}
      </div>
    </li>
  );
}

function HiddenRow({ def, row, onToggle }: { def: CatalogDef; row?: Row; onToggle: (v: boolean) => void }) {
  const { t } = useI18n();
  return (
    <li className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate">{row?.name || def.name || def.id}</p>
        <p className="text-xs text-gray-400 dark:text-gray-500 truncate">
          {t(`type.${def.type}`)} · {t(`kind.${row?.kind ?? def.source.kind}`)}
          {row && !row.available && row.reason ? ` · ${reasonText(t, row.reason)}` : ''}
        </p>
      </div>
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
  const shown = draft.filter((c) => c.home !== false);
  const hidden = draft.filter((c) => c.home === false);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-800 dark:text-white">{t('home.title')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('home.summary', { shown: shown.length, hidden: hidden.length })}</p>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={shown.map(keyOf)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-2.5">
            {shown.map((c) => (
              <RowCard key={keyOf(c)} def={c} row={rows.get(keyOf(c))} slug={current.slug} version={detail.updatedAt} onToggle={(v) => toggle(keyOf(c), v)} />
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
              <HiddenRow key={keyOf(c)} def={c} row={rows.get(keyOf(c))} onToggle={(v) => toggle(keyOf(c), v)} />
            ))}
          </ul>
        </details>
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
