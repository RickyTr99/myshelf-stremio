// Nuvio collections of the profile: collections and their folders, ordered by dragging, edited in popups.
// Changes stay local until "Save"; Nuvio reads them from collections.json, imported again after a change.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  DndContext, KeyboardSensor, MouseSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, GripVertical, Pencil, Pin, Plus } from 'lucide-react';
import { api, type Builtins, type Collection, type Folder } from '../api';
import { CollectionEditor, FolderEditor } from '../components/CollectionEditors';
import { useProfileDraft } from '../draft';
import { useI18n } from '../i18n';
import { BTN_PRIMARY, CHIP, H1 } from '../ui';
import { InfoTip } from '../components/InfoTip';
import { ago } from '../time';

const ASPECT: Record<string, string> = { POSTER: 'aspect-[2/3]', SQUARE: 'aspect-square', LANDSCAPE: 'aspect-video' };
const WIDTH: Record<string, string> = { POSTER: 'w-[88px] sm:w-[104px]', SQUARE: 'w-[120px] sm:w-[136px]', LANDSCAPE: 'w-[150px] sm:w-[184px]' };

/** Collections drag from their handle. */
function useHandleSensors() {
  return useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/**
 * Folder tiles drag from anywhere: with the mouse after a few pixels, on touch after a long press, so a swipe on a
 * tile still scrolls the page. A tap opens the editor.
 */
function useTileSensors() {
  return useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
}

/** Folder tile: the cover Nuvio will show (own image, or the one MyShelf draws), title below. */
function FolderTile({ folder, cover, onEdit }: { folder: Folder; cover?: string; onEdit: () => void }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: folder.id });
  const shape = folder.tileShape ?? 'SQUARE';
  const src = folder.coverImageUrl || folder.customCoverImageUrl || cover;
  const empty = folder.catalogSources.length === 0;
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`shrink-0 ${WIDTH[shape]} ${isDragging ? 'z-10 opacity-80' : ''}`}
    >
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={onEdit}
        className={`relative block w-full ${ASPECT[shape]} rounded-xl overflow-hidden bg-gray-100 dark:bg-gray-800 ring-1 ring-black/5 dark:ring-white/10 lift hover:ring-2 hover:ring-accent-400/60 transition-shadow select-none [-webkit-touch-callout:none] ${isDragging ? 'shadow-xl' : ''}`}
      >
        {src ? (
          <img src={src} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-sm font-semibold text-gray-500 dark:text-gray-400">{folder.title}</span>
        )}
        {empty && (
          <span className={`${CHIP} absolute top-1.5 left-1.5 gap-1 bg-amber-100 text-amber-800`}>
            <AlertTriangle size={11} /> {t('collections.folder_empty')}
          </span>
        )}
      </button>
      <p className="mt-1 text-xs font-medium text-gray-600 dark:text-gray-300 truncate" title={folder.title}>{folder.title}</p>
    </li>
  );
}

function CollectionCard({
  col,
  covers,
  onEdit,
  onEditFolder,
  onNewFolder,
  onMoveFolder,
}: {
  col: Collection;
  covers: Record<string, string>;
  onEdit: () => void;
  onEditFolder: (f: Folder) => void;
  onNewFolder: () => void;
  onMoveFolder: (from: string, to: string) => void;
}) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: col.id });
  const sensors = useTileSensors();
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over && active.id !== over.id) onMoveFolder(String(active.id), String(over.id));
  };

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`group relative py-6 flex flex-col gap-4 border-t border-gray-200 dark:border-white/[0.07] ${isDragging ? 'z-10 bg-page rounded-3xl shadow-2xl ring-1 ring-accent-400/40 px-4 -mx-4' : ''}`}
    >
      <div className="flex items-center gap-2">
        <button
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={t('home.drag')}
          className="shrink-0 -ml-1 w-7 flex justify-center text-gray-300 dark:text-gray-600 hover:text-gray-500 cursor-grab active:cursor-grabbing touch-none"
        >
          <GripVertical size={20} />
        </button>
        <button type="button" onClick={onEdit} className="min-w-0 flex-1 text-left">
          <span className="font-display text-lg font-semibold tracking-tight text-gray-900 dark:text-white break-words hover:underline decoration-gray-300 underline-offset-2">{col.title}</span>
          <span className="ml-2 text-sm text-gray-400">{col.folders.length}</span>
        </button>
        {col.pinToTop && <Pin size={15} className="shrink-0 text-accent-600 dark:text-accent-400" aria-label={t('collections.pin')} />}
        <button
          type="button"
          onClick={onEdit}
          aria-label={t('common.edit')}
          title={t('common.edit')}
          className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5"
        >
          <Pencil size={17} />
        </button>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={col.folders.map((f) => f.id)} strategy={rectSortingStrategy}>
          <ul className="flex flex-wrap gap-2.5">
            {col.folders.map((f) => (
              <FolderTile key={f.id} folder={f} cover={covers[f.id]} onEdit={() => onEditFolder(f)} />
            ))}
            <li className={`shrink-0 ${WIDTH.LANDSCAPE}`}>
              <button
                type="button"
                onClick={onNewFolder}
                className={`w-full ${ASPECT.LANDSCAPE} rounded-xl border-2 border-dashed border-gray-200 dark:border-gray-700 text-gray-400 hover:text-accent-700 hover:border-accent-400 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors`}
              >
                <Plus size={16} /> {t('collections.new_folder')}
              </button>
            </li>
          </ul>
        </SortableContext>
      </DndContext>
    </li>
  );
}

type Editor =
  | { kind: 'collection'; editing: Collection | null }
  | { kind: 'folder'; editing: Folder | null; collectionId: string };

export default function Collections() {
  const { t, lang } = useI18n();
  const { slug, detail, draft, setDraft, placeholder, saveBar } = useProfileDraft('collections');
  const [builtins, setBuiltins] = useState<Builtins | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [editor, setEditor] = useState<Editor | null>(null);
  const sensors = useHandleSensors();
  const version = detail?.updatedAt;

  useEffect(() => {
    if (!slug) return;
    let live = true;
    api<Builtins>(`/profiles/${slug}/builtins`)
      .then((b) => live && setBuiltins(b))
      .catch(() => {
        /* catalog names fall back to IDs */
      });
    return () => {
      live = false;
    };
  }, [slug]);

  // Covers of saved folders. They are computed in the background after a change: ask again while some are missing.
  useEffect(() => {
    if (!slug || version === undefined) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchCovers = (attempt: number) =>
      api<{ covers: Record<string, string>; pending: boolean }>(`/profiles/${slug}/covers`)
        .then((r) => {
          if (!live) return;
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
  }, [slug, version]);

  if (placeholder || !detail || !slug) return placeholder;

  const folders = draft.reduce((n, c) => n + c.folders.length, 0);
  const saved = new Map((detail.profile.collections ?? []).flatMap((c) => c.folders).map((f) => [f.id, JSON.stringify(f)]));
  // A cover picked for the saved folder no longer matches once its title, shape or catalogs change.
  const coverOf = (f: Folder) => (saved.get(f.id) === JSON.stringify(f) ? covers[f.id] : undefined);
  const coversFor = (col: Collection) => Object.fromEntries(col.folders.flatMap((f) => (coverOf(f) ? [[f.id, coverOf(f)!]] : [])));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setDraft((d) => {
      const from = d.findIndex((c) => c.id === active.id);
      const to = d.findIndex((c) => c.id === over.id);
      return from < 0 || to < 0 ? d : arrayMove(d, from, to);
    });
  };

  const moveFolder = (colId: string, from: string, to: string) =>
    setDraft((d) =>
      d.map((c) => {
        if (c.id !== colId) return c;
        const a = c.folders.findIndex((f) => f.id === from);
        const b = c.folders.findIndex((f) => f.id === to);
        return a < 0 || b < 0 ? c : { ...c, folders: arrayMove(c.folders, a, b) };
      }),
    );

  const applyCollection = (col: Collection) =>
    setDraft((d) => (d.some((c) => c.id === col.id) ? d.map((c) => (c.id === col.id ? col : c)) : [...d, col]));

  // An edited folder stays in place; a new one, or one moved to another collection, goes at the end.
  const applyFolder = (folder: Folder, target: string) =>
    setDraft((d) => {
      const inTarget = d.find((c) => c.id === target)?.folders.some((f) => f.id === folder.id);
      return d.map((c) => {
        if (c.id === target) {
          return { ...c, folders: inTarget ? c.folders.map((f) => (f.id === folder.id ? folder : f)) : [...c.folders, folder] };
        }
        return { ...c, folders: c.folders.filter((f) => f.id !== folder.id) };
      });
    });

  const removeFolder = (id: string) => setDraft((d) => d.map((c) => ({ ...c, folders: c.folders.filter((f) => f.id !== id) })));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h1 className={`${H1} flex items-baseline gap-3`}>
            {t('collections.title')}
            <span className="font-sans text-sm font-medium tracking-normal text-gray-500 dark:text-gray-400">{t('collections.summary', { c: draft.length, f: folders })}</span>
          </h1>
          {/* Nuvio keeps its own copy of the collections: say when it is out of date. */}
          {detail.collectionsSync?.current ? (
            <p className="mt-2 flex items-center gap-2 text-[13px] text-gray-500 dark:text-gray-400">
              <span className="w-[7px] h-[7px] rounded-full bg-emerald-500" />
              {t('collections.sync_ok')}
              <InfoTip label={t('collections.sync_ok')}>{t('collections.synced', { x: ago(detail.collectionsSync.at, lang) })}</InfoTip>
            </p>
          ) : (
            <p className="mt-2 flex items-center gap-2 text-[13px] text-amber-700 dark:text-amber-300">
              <span className="w-[7px] h-[7px] rounded-full bg-amber-500" />
              <Link to="/install" className="hover:underline underline-offset-2">{t('collections.sync_old')}</Link>
              <InfoTip label={t('collections.sync_old')}>
                {detail.collectionsSync ? t('collections.outdated', { x: ago(detail.collectionsSync.at, lang) }) : t('collections.never_synced')}
              </InfoTip>
            </p>
          )}
        </div>
        <button className={`${BTN_PRIMARY} ml-auto`} onClick={() => setEditor({ kind: 'collection', editing: null })} aria-label={t('collections.new')}>
          <Plus size={18} strokeWidth={2.4} /> <span className="hidden sm:inline">{t('collections.new')}</span>
        </button>
      </div>

      {draft.length === 0 && <p className="py-10 text-center text-gray-400">{t('collections.empty')}</p>}

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={draft.map((c) => c.id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col stagger">
            {draft.map((col) => (
              <CollectionCard
                key={col.id}
                col={col}
                covers={coversFor(col)}
                onEdit={() => setEditor({ kind: 'collection', editing: col })}
                onEditFolder={(f) => setEditor({ kind: 'folder', editing: f, collectionId: col.id })}
                onNewFolder={() => setEditor({ kind: 'folder', editing: null, collectionId: col.id })}
                onMoveFolder={(a, b) => moveFolder(col.id, a, b)}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      {editor?.kind === 'collection' && (
        <CollectionEditor
          editing={editor.editing ?? undefined}
          onApply={applyCollection}
          onDelete={editor.editing ? () => setDraft((d) => d.filter((c) => c.id !== editor.editing!.id)) : undefined}
          onClose={() => setEditor(null)}
        />
      )}
      {editor?.kind === 'folder' && (
        <FolderEditor
          slug={slug}
          editing={editor.editing ?? undefined}
          collectionId={editor.collectionId}
          collections={draft}
          catalogs={detail.profile.catalogs}
          builtins={builtins}
          onApply={applyFolder}
          onDelete={editor.editing ? () => removeFolder(editor.editing!.id) : undefined}
          onClose={() => setEditor(null)}
        />
      )}

      {saveBar}
    </div>
  );
}
