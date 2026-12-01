// Titles of a hand-picked row ("list" source): small posters in the row's order, dragged to reorder, removed, and
// added from the profile's search.
import { useEffect, useRef, useState } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { GripVertical, Plus, Search, X } from 'lucide-react';
import { api, type Kind } from '../api';
import { useI18n } from '../i18n';
import { INPUT } from '../ui';

export const LIST_MAX = 500;
export const LIST_ITEM = /^(tt\d+|tmdb:\d+)$/;

interface Title { id: string; name?: string; year?: string; poster?: string; missing?: boolean }
interface FindRow { type: Kind; items: Array<{ type: Kind; id: string; name: string; year?: string; poster?: string }> }

function Poster({ src }: { src?: string }) {
  return src
    ? <img src={src} alt="" loading="lazy" className="w-8 h-12 shrink-0 rounded-md object-cover bg-gray-800" />
    : <span className="w-8 h-12 shrink-0 rounded-md bg-gray-800" />;
}

function Item({ id, title, index, onRemove }: { id: string; title?: Title; index: number; onRemove: () => void }) {
  const { t } = useI18n();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`flex items-center gap-2 py-1.5 ${isDragging ? 'relative z-10 bg-gray-900 rounded-lg' : ''}`}
    >
      <button
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        type="button"
        aria-label={t('home.drag')}
        className="w-6 h-10 shrink-0 flex items-center justify-center text-gray-500 hover:text-gray-300 cursor-grab active:cursor-grabbing touch-none"
      >
        <GripVertical size={16} />
      </button>
      <span className="w-6 shrink-0 text-xs tabular-nums text-gray-400">{index + 1}</span>
      <Poster src={title?.poster} />
      <span className="min-w-0 flex-1 flex flex-col">
        <span className={`text-sm truncate ${title?.missing ? 'text-amber-300' : 'text-gray-200'}`}>
          {title?.missing ? t('list.missing') : (title?.name ?? '…')}
        </span>
        <span className="text-xs text-gray-500 font-mono truncate">{[title?.year, id].filter(Boolean).join(' · ')}</span>
      </span>
      <button type="button" aria-label={t('common.remove')} onClick={onRemove} className="p-1.5 rounded-lg text-gray-400 hover:text-red-500">
        <X size={16} />
      </button>
    </li>
  );
}

export function ListEditor({ slug, type, items, onChange }: { slug: string; type: Kind; items: string[]; onChange: (items: string[]) => void }) {
  const { t } = useI18n();
  const [titles, setTitles] = useState<Map<string, Title>>(() => new Map());
  const asked = useRef(new Set<string>());

  // Names and posters of the IDs not known yet (saved rows, IDs typed in Advanced).
  useEffect(() => {
    const missing = items.filter((id) => !titles.has(id) && !asked.current.has(`${type}:${id}`));
    if (!missing.length) return;
    missing.forEach((id) => asked.current.add(`${type}:${id}`));
    api<{ items: Title[] }>(`/profiles/${slug}/titles`, { method: 'POST', body: { type, ids: missing } })
      .then((r) => setTitles((m) => new Map([...m, ...r.items.map((x) => [x.id, x] as const)])))
      .catch(() => undefined);
  }, [items, titles, slug, type]);

  // Search: the profile's search, titles of the row's type only.
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Title[]>([]);
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api<{ rows: FindRow[] }>(`/profiles/${slug}/find?q=${encodeURIComponent(query)}`)
        .then((r) => {
          if (!live) return;
          const seen = new Set<string>();
          setResults(r.rows.flatMap((row) => row.items).filter((x) => x.type === type && LIST_ITEM.test(x.id) && !seen.has(x.id) && (seen.add(x.id), true)).slice(0, 8));
        })
        .catch(() => live && setResults([]));
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, slug, type]);

  const add = (x: Title) => {
    setTitles((m) => new Map(m).set(x.id, x));
    if (!items.includes(x.id) && items.length < LIST_MAX) onChange([...items, x.id]);
  };

  const sensors = useSensors(useSensor(PointerSensor), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onChange(arrayMove(items, items.indexOf(String(active.id)), items.indexOf(String(over.id))));
  };

  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
          <SortableContext items={items} strategy={verticalListSortingStrategy}>
            <ol className="flex flex-col divide-y divide-white/[0.06]">
              {items.map((id, i) => (
                <Item key={id} id={id} index={i} title={titles.get(id)} onRemove={() => onChange(items.filter((x) => x !== id))} />
              ))}
            </ol>
          </SortableContext>
        </DndContext>
      )}
      <div className="relative">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
        <input className={`${INPUT} pl-9`} value={q} placeholder={t('list.add')} onChange={(e) => setQ(e.target.value)} />
      </div>
      {results.length > 0 && (
        <ul className="flex flex-col divide-y divide-white/[0.06]">
          {results.map((x) => {
            const added = items.includes(x.id);
            return (
              <li key={x.id}>
                <button
                  type="button"
                  disabled={added}
                  onClick={() => add(x)}
                  className="w-full flex items-center gap-2 py-1.5 text-left disabled:opacity-40 hover:bg-white/[0.03] rounded-lg"
                >
                  <Poster src={x.poster} />
                  <span className="min-w-0 flex-1 text-sm text-gray-200 truncate">{x.name}</span>
                  <span className="text-xs text-gray-500 tabular-nums">{x.year}</span>
                  <span className="w-8 flex justify-center text-gray-400">{added ? null : <Plus size={16} />}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** IDs typed one per line (Advanced): valid ones only, without repeats, in order. */
export function parseListText(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const id = raw.trim();
    if (LIST_ITEM.test(id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, LIST_MAX);
}
