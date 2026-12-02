// Collections in the home: a compact card in the list (name, folders, small covers) and a large panel to edit one
// (folders ordered by dragging, collection and folder editors on top). Changes go to the home's draft.
import { useRef, useState } from 'react';
import {
  DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { AlertTriangle, GripVertical, Layers, Pencil, Pin, Plus, SlidersHorizontal, X } from 'lucide-react';
import type { Builtins, CatalogDef, Collection, Folder } from '../api';
import { useI18n } from '../i18n';
import { BTN_GHOST, CHIP } from '../ui';
import { CollectionEditor, FolderEditor } from './CollectionEditors';
import { Modal } from './Modal';
import { useDragScroll, useEdgeFade } from './PosterStrip';

const ASPECT: Record<string, string> = { POSTER: 'aspect-[2/3]', SQUARE: 'aspect-square', LANDSCAPE: 'aspect-video' };
const WIDTH: Record<string, string> = { POSTER: 'w-[88px] sm:w-[104px]', SQUARE: 'w-[120px] sm:w-[136px]', LANDSCAPE: 'w-[150px] sm:w-[184px]' };

const coverSrc = (f: Folder, cover?: string) => f.coverImageUrl || f.customCoverImageUrl || cover;

/** "Collection · 5 folders" */
function meta(t: (k: string, v?: Record<string, string | number>) => string, col: Collection) {
  return `${t('home.collection')} · ${t('home.folders', { n: col.folders.length })}`;
}

/** Card of a collection in the home list: drag handle, name, small covers of its folders; a click opens the panel. */
export function CollectionCard({ col, covers, onOpen, index }: { col: Collection; covers: Record<string, string>; onOpen: () => void; index: number }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `collection:${col.id}` });
  const strip = useRef<HTMLDivElement>(null);
  useDragScroll(strip, false);
  useEdgeFade(strip);
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition, animationDelay: `${Math.min(index, 8) * 45}ms` }}
      className={`key key-hover torch group rounded-2xl pl-3 pr-4 sm:pr-5 pt-4 pb-5 ${isDragging ? 'z-10 !shadow-[0_0_0_1px_var(--color-accent-400),0_24px_60px_rgba(0,0,0,0.5)]' : ''}`}
    >
      <div className="flex items-start gap-x-2">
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
          <button type="button" onClick={onOpen} className="text-left inline-flex items-baseline gap-2 font-display text-lg sm:text-xl font-medium text-gray-900 dark:text-white leading-snug break-words">
            <Layers size={17} className="shrink-0 self-center text-accent-300" aria-hidden />
            {col.title}
          </button>
          <span className="font-mono text-[12px] text-gray-500 tabular-nums">{meta(t, col)}</span>
          {col.pinToTop && (
            <span className="inline-flex items-center gap-1 text-[13px] text-accent-300">
              <Pin size={13} /> {t('collections.pin')}
            </span>
          )}
        </div>
        <div className="shrink-0 flex items-center -mr-2">
          <button type="button" onClick={onOpen} aria-label={t('common.edit')} title={t('common.edit')} className={BTN_GHOST}>
            <Pencil size={17} />
          </button>
        </div>
      </div>
      {/* Covers scroll sideways (swipe, or drag with the mouse); a tap opens the panel. */}
      <div ref={strip} onClick={onOpen} className="fade-x mt-4 ml-1 flex gap-2 overflow-x-auto select-none cursor-pointer [@media(hover:hover)]:cursor-grab data-[dragging]:cursor-grabbing data-[dragging]:*:pointer-events-none">
        {col.folders.length === 0 && <span className="text-sm text-gray-500">{t('collections.folder_empty')}</span>}
        {col.folders.map((f) => {
          const src = coverSrc(f, covers[f.id]);
          return (
            <span
              key={f.id}
              className={`relative shrink-0 h-[64px] sm:h-[76px] ${ASPECT[f.tileShape ?? 'SQUARE']} rounded-lg overflow-hidden bg-gray-800 ring-1 ring-white/10`}
            >
              {src ? (
                <img src={src} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
              ) : (
                <span className="absolute inset-0 flex items-center justify-center p-1 text-center text-[11px] font-semibold leading-tight text-gray-400">{f.title}</span>
              )}
            </span>
          );
        })}
      </div>
    </li>
  );
}

/**
 * Folder tiles drag from anywhere: with the mouse after a few pixels, on touch after a long press, so a swipe on a
 * tile still scrolls. A tap opens the editor.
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
  const src = coverSrc(folder, cover);
  const empty = folder.catalogSources.length === 0;
  return (
    <li ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }} className={`shrink-0 ${WIDTH[shape]} ${isDragging ? 'z-10 opacity-80' : ''}`}>
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={onEdit}
        className={`relative block w-full ${ASPECT[shape]} rounded-xl overflow-hidden bg-gray-800 ring-1 ring-white/10 lift hover:ring-2 hover:ring-accent-400/60 transition-shadow select-none [-webkit-touch-callout:none] ${isDragging ? 'shadow-xl' : ''}`}
      >
        {src ? (
          <img src={src} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-sm font-semibold text-gray-400">{folder.title}</span>
        )}
        {empty && (
          <span className={`${CHIP} absolute top-1.5 left-1.5 gap-1 bg-amber-100 text-amber-800`}>
            <AlertTriangle size={11} /> {t('collections.folder_empty')}
          </span>
        )}
      </button>
      <p className="mt-1 text-xs font-medium text-gray-300 truncate" title={folder.title}>{folder.title}</p>
    </li>
  );
}

type Inner = { kind: 'collection' } | { kind: 'folder'; editing: Folder | null };

/** Large panel of one collection: its folders, and the editors of the collection and of a folder on top. */
export function CollectionPanel({
  slug,
  id,
  collections,
  setCollections,
  covers,
  catalogs,
  builtins,
  onClose,
}: {
  slug: string;
  id: string;
  /** The draft's collections; the panel shows the one with `id`. */
  collections: Collection[];
  setCollections: (f: (c: Collection[]) => Collection[]) => void;
  covers: Record<string, string>;
  /** The profile's rows (saved), for the folder editor. */
  catalogs: CatalogDef[];
  builtins: Builtins | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [inner, setInner] = useState<Inner | null>(null);
  const sensors = useTileSensors();
  const col = collections.find((c) => c.id === id);
  if (!col) return null;

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setCollections((d) =>
      d.map((c) => {
        if (c.id !== id) return c;
        const a = c.folders.findIndex((f) => f.id === active.id);
        const b = c.folders.findIndex((f) => f.id === over.id);
        return a < 0 || b < 0 ? c : { ...c, folders: arrayMove(c.folders, a, b) };
      }),
    );
  };

  // An edited folder stays in place; a new one, or one moved to another collection, goes at the end.
  const applyFolder = (folder: Folder, target: string) =>
    setCollections((d) => {
      const inTarget = d.find((c) => c.id === target)?.folders.some((f) => f.id === folder.id);
      return d.map((c) => {
        if (c.id === target) {
          return { ...c, folders: inTarget ? c.folders.map((f) => (f.id === folder.id ? folder : f)) : [...c.folders, folder] };
        }
        return { ...c, folders: c.folders.filter((f) => f.id !== folder.id) };
      });
    });

  return (
    <Modal size="full" onClose={onClose}>
      {({ close }) => (
        <>
          <header className="flex items-start gap-3 px-5 sm:px-6 pt-5 pb-4">
            <div className="min-w-0 flex-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-xl sm:text-2xl font-medium text-white break-words">{col.title}</h2>
              <span className="font-mono text-[12px] text-gray-500 tabular-nums">{meta(t, col)}</span>
              {col.pinToTop && <Pin size={14} className="self-center text-accent-300" aria-label={t('collections.pin')} />}
            </div>
            <button type="button" onClick={() => setInner({ kind: 'collection' })} aria-label={t('collections.edit_collection')} title={t('collections.edit_collection')} className={BTN_GHOST}>
              <SlidersHorizontal size={18} />
            </button>
            <button type="button" onClick={close} aria-label={t('common.close')} className={`${BTN_GHOST} -mr-2`}>
              <X size={20} />
            </button>
          </header>
          <div className="flex-1 overflow-y-auto px-5 sm:px-6 pb-6">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={col.folders.map((f) => f.id)} strategy={rectSortingStrategy}>
                <ul className="flex flex-wrap gap-2.5">
                  {col.folders.map((f) => (
                    <FolderTile key={f.id} folder={f} cover={covers[f.id]} onEdit={() => setInner({ kind: 'folder', editing: f })} />
                  ))}
                  <li className={`shrink-0 ${WIDTH.LANDSCAPE}`}>
                    <button
                      type="button"
                      onClick={() => setInner({ kind: 'folder', editing: null })}
                      className={`w-full ${ASPECT.LANDSCAPE} rounded-xl border-2 border-dashed border-gray-700 text-gray-400 hover:text-accent-300 hover:border-accent-400 flex items-center justify-center gap-1.5 text-sm font-medium transition-colors`}
                    >
                      <Plus size={16} /> {t('collections.new_folder')}
                    </button>
                  </li>
                </ul>
              </SortableContext>
            </DndContext>
          </div>

          {inner?.kind === 'collection' && (
            <CollectionEditor
              editing={col}
              onApply={(c) => setCollections((d) => d.map((x) => (x.id === c.id ? c : x)))}
              onDelete={() => {
                setCollections((d) => d.filter((c) => c.id !== id));
                onClose();
              }}
              onClose={() => setInner(null)}
            />
          )}
          {inner?.kind === 'folder' && (
            <FolderEditor
              slug={slug}
              editing={inner.editing ?? undefined}
              collectionId={id}
              collections={collections}
              catalogs={catalogs}
              builtins={builtins}
              onApply={applyFolder}
              onDelete={inner.editing ? () => setCollections((d) => d.map((c) => ({ ...c, folders: c.folders.filter((f) => f.id !== inner.editing!.id) }))) : undefined}
              onClose={() => setInner(null)}
            />
          )}
        </>
      )}
    </Modal>
  );
}
