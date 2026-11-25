// Popups of the Collections page: a collection (title, Nuvio display options) and a folder (title, tile, cover,
// catalogs with a preview). Nothing is saved here: "Apply" changes the page's draft.
import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import type { Builtins, CatalogDef, CatalogSource, Collection, Folder, Kind, TileShape, ViewMode } from '../api';
import { useI18n } from '../i18n';
import { BTN_PRIMARY, BTN_SECONDARY, INPUT, LABEL, pointerFine } from '../ui';
import { ConfirmPopover } from './ConfirmPopover';
import { Modal } from './Modal';
import { PosterStrip } from './PosterStrip';
import { BuiltinPicker, Segmented, keyOf, type PickerEntry } from './RowEditor';
import { Toggle } from './Toggle';

/** Random ID like Nuvio's (crypto.randomUUID needs https, which a LAN address doesn't have). */
export function newUuid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function Header({ title, close }: { title: string; close: () => void }) {
  const { t } = useI18n();
  return (
    <header className="flex items-center gap-3 px-4 sm:px-5 py-3.5 border-b border-gray-100 dark:border-gray-800">
      <h2 className="flex-1 min-w-0 font-semibold text-lg text-gray-800 dark:text-white truncate">{title}</h2>
      <button type="button" onClick={close} aria-label={t('common.close')} className="p-1.5 -mr-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-black/5 dark:hover:bg-white/5">
        <X size={20} />
      </button>
    </header>
  );
}

function Footer({
  close,
  canApply,
  isNew,
  onApply,
  deleteMessage,
  onDelete,
}: {
  close: () => void;
  canApply: boolean;
  isNew: boolean;
  onApply: () => void;
  deleteMessage: string;
  onDelete?: () => void;
}) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  return (
    <footer className="flex items-center gap-2 px-4 sm:px-5 py-3 border-t border-gray-100 dark:border-gray-800">
      {onDelete && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setConfirm((v) => !v)}
            className="inline-flex items-center gap-2 h-10 px-3 rounded-xl text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
          >
            <Trash2 size={16} /> <span className="hidden sm:inline">{t('common.delete')}</span>
          </button>
          <ConfirmPopover
            open={confirm}
            message={deleteMessage}
            confirmLabel={t('common.delete')}
            onCancel={() => setConfirm(false)}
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
        disabled={!canApply}
        onClick={() => {
          onApply();
          close();
        }}
      >
        {isNew ? t('common.add') : t('common.apply')}
      </button>
    </footer>
  );
}

export function CollectionEditor({
  editing,
  onApply,
  onDelete,
  onClose,
}: {
  editing?: Collection;
  onApply: (c: Collection) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(editing?.title ?? '');
  const [pinToTop, setPinToTop] = useState(editing?.pinToTop ?? false);
  const [showAllTab, setShowAllTab] = useState(editing?.showAllTab ?? true);
  const [glow, setGlow] = useState(editing?.focusGlowEnabled ?? true);
  const [viewMode, setViewMode] = useState<ViewMode>(editing?.viewMode ?? 'FOLLOW_LAYOUT');

  return (
    <Modal size="md" onClose={onClose}>
      {({ close }) => (
        <>
          <Header title={editing ? t('collections.edit_collection') : t('collections.new_collection_title')} close={close} />
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 flex flex-col gap-5">
            <label>
              <span className={LABEL}>{t('collections.name')}</span>
              <input className={INPUT} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} autoFocus={pointerFine()} />
            </label>
            <div>
              <span className={LABEL}>{t('collections.view')}</span>
              <Segmented
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'FOLLOW_LAYOUT', label: t('collections.view_follow') },
                  { value: 'ROWS', label: t('collections.view_rows') },
                  { value: 'TABBED_GRID', label: t('collections.view_grid') },
                ]}
              />
            </div>
            {(
              [
                [t('collections.pin'), pinToTop, setPinToTop],
                [t('collections.all_tab'), showAllTab, setShowAllTab],
                [t('collections.glow'), glow, setGlow],
              ] as const
            ).map(([label, value, set]) => (
              <div key={label} className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{label}</span>
                <Toggle checked={value} onChange={set} label={label} />
              </div>
            ))}
          </div>
          <Footer
            close={close}
            isNew={!editing}
            canApply={title.trim() !== ''}
            onApply={() =>
              onApply({
                backdropImageUrl: null,
                ...editing,
                id: editing?.id ?? newUuid(),
                title: title.trim(),
                pinToTop,
                focusGlowEnabled: glow,
                viewMode,
                showAllTab,
                folders: editing?.folders ?? [],
              })
            }
            deleteMessage={t('collections.delete_collection')}
            onDelete={onDelete}
          />
        </>
      )}
    </Modal>
  );
}

export function FolderEditor({
  slug,
  editing,
  collectionId,
  collections,
  catalogs,
  builtins,
  onApply,
  onDelete,
  onClose,
}: {
  slug: string;
  editing?: Folder;
  /** The collection the folder is in (or will be added to). */
  collectionId: string;
  collections: Collection[];
  /** The profile's rows (saved). */
  catalogs: CatalogDef[];
  builtins: Builtins | null;
  /** `collectionId` may differ from the original one: the folder moves there. */
  onApply: (f: Folder, collectionId: string) => void;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [title, setTitle] = useState(editing?.title ?? '');
  const [shape, setShape] = useState<TileShape>(editing?.tileShape ?? 'LANDSCAPE');
  const [cover, setCover] = useState(editing?.coverImageUrl ?? editing?.customCoverImageUrl ?? '');
  const [hideTitle, setHideTitle] = useState(editing?.hideTitle ?? false);
  const [sources, setSources] = useState<CatalogSource[]>(editing?.catalogSources ?? []);
  const [target, setTarget] = useState(collectionId);
  const [selected, setSelected] = useState(0);
  const [adding, setAdding] = useState(!editing);

  // Profile rows first (they have the user's names), then predefined catalogs not already rows.
  const entries = useMemo<PickerEntry[]>(() => {
    const rows = catalogs.filter((c) => c.source.kind !== 'search').map((c) => ({
      id: c.id,
      type: c.type,
      name: c.name || builtins?.catalogs.find((b) => keyOf(b) === keyOf(c))?.name || c.id,
      family: 'profile' as const,
    }));
    const rowKeys = new Set(rows.map(keyOf));
    return [...rows, ...(builtins?.catalogs.filter((b) => !rowKeys.has(keyOf(b))) ?? [])];
  }, [catalogs, builtins]);
  const nameOf = (s: CatalogSource) => entries.find((e) => keyOf(e) === `${s.type}:${s.catalogId}`)?.name ?? s.catalogId;
  const taken = new Set(sources.map((s) => `${s.type}:${s.catalogId}`));

  // The selected source previewed through the draft endpoint: a predefined catalog the profile doesn't use yet is
  // added as a hidden row, as the server does for collection sources.
  const current = sources[Math.min(selected, sources.length - 1)];
  const draft = useMemo(() => {
    if (!current) return undefined;
    const has = catalogs.some((c) => c.type === current.type && c.id === current.catalogId);
    return has ? catalogs : [...catalogs, { id: current.catalogId, type: current.type, name: '', home: false, source: { kind: 'builtin' } }];
  }, [catalogs, current]);

  const move = (i: number, to: number) => {
    const next = [...sources];
    [next[i], next[to]] = [next[to]!, next[i]!];
    setSources(next);
    if (selected === i) setSelected(to);
  };

  return (
    <Modal size="xl" onClose={onClose}>
      {({ close }) => (
        <>
          <Header title={editing ? t('collections.edit_folder') : t('collections.new_folder_title')} close={close} />
          <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 flex flex-col gap-5">
            <div className="grid sm:grid-cols-2 gap-4">
              <label>
                <span className={LABEL}>{t('collections.name')}</span>
                <input className={INPUT} value={title} maxLength={60} onChange={(e) => setTitle(e.target.value)} autoFocus={pointerFine()} />
              </label>
              {collections.length > 1 && (
                <label>
                  <span className={LABEL}>{t('collections.move_to')}</span>
                  <select className={INPUT} value={target} onChange={(e) => setTarget(e.target.value)}>
                    {collections.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </label>
              )}
            </div>

            <div>
              <span className={LABEL}>{t('collections.catalogs')}</span>
              {sources.length > 0 && (
                <ol className="mb-2 rounded-xl border border-gray-200 dark:border-gray-800 divide-y divide-gray-100 dark:divide-gray-800">
                  {sources.map((s, i) => (
                    <li key={`${s.type}:${s.catalogId}`} className={`flex items-center gap-1 pl-1 pr-1 py-1 ${current === s ? 'bg-accent-50 dark:bg-accent-400/10' : ''}`}>
                      <button type="button" onClick={() => setSelected(i)} className="min-w-0 flex-1 text-left px-2 py-1">
                        <span className="block text-sm font-medium text-gray-700 dark:text-gray-200 truncate">{nameOf(s)}</span>
                        <span className="block text-[11px] text-gray-400 truncate">{t(`type.${s.type}`)} · <span className="font-mono">{s.catalogId}</span></span>
                      </button>
                      {[
                        { Icon: ArrowUp, label: t('editor.up'), to: i - 1 },
                        { Icon: ArrowDown, label: t('editor.down'), to: i + 1 },
                      ].map(({ Icon, label, to }) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={label}
                          disabled={to < 0 || to >= sources.length}
                          onClick={() => move(i, to)}
                          className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
                        >
                          <Icon size={16} />
                        </button>
                      ))}
                      <button
                        type="button"
                        aria-label={t('common.remove')}
                        onClick={() => {
                          setSources(sources.filter((_, j) => j !== i));
                          if (selected >= i && selected > 0) setSelected(selected - 1);
                        }}
                        className="p-1.5 rounded-lg text-gray-400 hover:text-red-500"
                      >
                        <X size={16} />
                      </button>
                    </li>
                  ))}
                </ol>
              )}
              {adding ? (
                <BuiltinPicker
                  entries={entries}
                  taken={taken}
                  takenLabel={t('collections.in_folder')}
                  showType
                  onPick={(e) => {
                    setSources([...sources, { addonId: '', type: e.type as Kind, catalogId: e.id, genre: null }]);
                    setSelected(sources.length);
                    if (!title.trim() && sources.length === 0) setTitle(e.name);
                  }}
                />
              ) : (
                <button type="button" className={`${BTN_SECONDARY} h-9`} onClick={() => setAdding(true)}>
                  <Plus size={16} /> {t('collections.add_catalog')}
                </button>
              )}
            </div>

            {current && draft && (
              <div>
                <span className={LABEL}>{t('editor.preview')} · {nameOf(current)}</span>
                <PosterStrip slug={slug} type={current.type} id={current.catalogId} version={0} draft={draft} eager size="small" />
              </div>
            )}

            <div>
              <span className={LABEL}>{t('collections.shape')}</span>
              <Segmented
                value={shape}
                onChange={setShape}
                options={[
                  { value: 'LANDSCAPE', label: t('editor.shape_landscape') },
                  { value: 'POSTER', label: t('editor.shape_poster') },
                  { value: 'SQUARE', label: t('editor.shape_square') },
                ]}
              />
            </div>
            <label>
              <span className={LABEL}>{t('collections.cover')}</span>
              <input className={INPUT} type="url" inputMode="url" value={cover} placeholder={t('collections.cover_hint')} onChange={(e) => setCover(e.target.value)} />
            </label>
            {cover.trim() && (
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{t('collections.hide_title')}</span>
                <Toggle checked={hideTitle} onChange={setHideTitle} label={t('collections.hide_title')} />
              </div>
            )}
          </div>
          <Footer
            close={close}
            isNew={!editing}
            canApply={title.trim() !== '' && sources.length > 0 && (!cover.trim() || /^https?:\/\//.test(cover.trim()))}
            onApply={() =>
              onApply(
                {
                  coverEmoji: null,
                  focusGifUrl: null,
                  focusGifEnabled: false,
                  heroBackdropUrl: null,
                  titleLogoUrl: null,
                  ...editing,
                  id: editing?.id ?? newUuid(),
                  title: title.trim(),
                  tileShape: shape,
                  ...(cover.trim()
                    ? { coverImageUrl: cover.trim(), customCoverImageUrl: null, hideTitle }
                    : { coverImageUrl: null, customCoverImageUrl: null, hideTitle: false }),
                  catalogSources: sources,
                },
                target,
              )
            }
            deleteMessage={t('collections.delete_folder')}
            onDelete={onDelete}
          />
        </>
      )}
    </Modal>
  );
}
