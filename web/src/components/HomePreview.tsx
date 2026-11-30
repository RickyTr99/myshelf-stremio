// Preview: the saved home as a client shows it, rows and collections in their order (pinned collections first),
// with the posters of every row and the folder covers of every collection. Rows the server can't serve are left out,
// as the client never gets them.
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, type CatalogDef, type Collection, type Folder, type ProfileDetail } from '../api';
import { useI18n } from '../i18n';
import { compose } from '../homeOrder';
import { keyOf } from './RowEditor';
import { PosterStrip, useDragScroll } from './PosterStrip';

const ASPECT: Record<string, string> = { POSTER: 'aspect-[2/3]', SQUARE: 'aspect-square', LANDSCAPE: 'aspect-video' };
const WIDTH: Record<string, string> = { POSTER: 'w-[92px] sm:w-[116px] lg:w-[132px]', SQUARE: 'w-[124px] sm:w-[148px]', LANDSCAPE: 'w-[180px] sm:w-[220px]' };

type Item = { key: string; col: Collection } | { key: string; def: CatalogDef; name: string };

const TITLE = 'font-display text-lg font-medium text-gray-900 dark:text-white mb-3';

function CollectionRow({ col, covers }: { col: Collection; covers: Record<string, string> }) {
  const ref = useRef<HTMLDivElement>(null);
  useDragScroll(ref, false);
  return (
    <section>
      <h2 className={TITLE}>{col.title}</h2>
      <div ref={ref} className="flex gap-3 overflow-x-auto select-none [@media(hover:hover)]:cursor-grab data-[dragging]:cursor-grabbing -mx-2 px-2 pb-1">
        {col.folders.map((f: Folder) => {
          const shape = f.tileShape ?? 'SQUARE';
          const src = f.coverImageUrl || f.customCoverImageUrl || covers[f.id];
          return (
            <div key={f.id} className={`shrink-0 ${WIDTH[shape]}`}>
              <div className={`relative ${ASPECT[shape]} rounded-xl overflow-hidden bg-gray-800 ring-1 ring-white/10`}>
                {src ? (
                  <img src={src} alt="" loading="lazy" draggable={false} className="absolute inset-0 w-full h-full object-cover" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center p-2 text-center text-[13px] font-semibold leading-tight text-gray-400">{f.coverEmoji || f.title}</span>
                )}
              </div>
              {!f.hideTitle && <p className="mt-2 text-[13px] font-semibold text-gray-900 dark:text-white line-clamp-2">{f.title}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function HomePreview({ slug }: { slug: string }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<ProfileDetail | null>(null);
  const [covers, setCovers] = useState<Record<string, string>>({});

  useEffect(() => {
    let live = true;
    api<ProfileDetail>(`/profiles/${slug}`).then((d) => live && setDetail(d)).catch(() => {});
    api<{ covers: Record<string, string> }>(`/profiles/${slug}/covers`).then((r) => live && setCovers(r.covers)).catch(() => {});
    return () => {
      live = false;
    };
  }, [slug]);

  const items = useMemo((): Item[] => {
    if (!detail) return [];
    const catalogs = detail.profile.catalogs;
    const collections = detail.profile.collections ?? [];
    const byKey = new Map(catalogs.map((c) => [keyOf(c), c]));
    const rowByKey = new Map(detail.rows.map((r) => [`${r.type}:${r.id}`, r]));
    const byId = new Map(collections.map((c) => [c.id, c]));
    return compose({ catalogs, collections }).flatMap((it): Item[] => {
      if (it.kind === 'collection') {
        const col = byId.get(it.id);
        return col && col.folders.length ? [{ key: `collection:${col.id}`, col }] : [];
      }
      const def = byKey.get(it.key);
      const row = rowByKey.get(it.key);
      if (!def || row?.available === false) return [];
      return [{ key: it.key, def, name: def.name || row?.name || def.id }];
    });
  }, [detail]);

  if (!detail) return null;
  return (
    <div className="flex flex-col gap-8 stagger">
      {items.map((it) =>
        'col' in it ? (
          <CollectionRow key={it.key} col={it.col} covers={covers} />
        ) : (
          <section key={it.key}>
            <h2 className={TITLE}>{[it.name, t(`type.${it.def.type}`)].join(' · ')}</h2>
            <PosterStrip slug={slug} type={it.def.type} id={it.def.id} version={detail.updatedAt} />
          </section>
        ),
      )}
    </div>
  );
}
