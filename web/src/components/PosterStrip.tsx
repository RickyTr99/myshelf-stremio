// First posters of a catalog, loaded when the row scrolls into view (a home has dozens of rows).
import { useEffect, useRef, useState } from 'react';
import { api, type Kind, type PreviewItem } from '../api';
import { useI18n } from '../i18n';

const SHOWN = 12;
const POSTER = 'shrink-0 w-[60px] sm:w-[68px] aspect-[2/3] rounded-md';

export function PosterStrip({ slug, type, id, version }: { slug: string; type: Kind; id: string; version: number }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [items, setItems] = useState<PreviewItem[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setVisible(true), { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setFailed(false);
    api<{ metas: PreviewItem[] }>(`/profiles/${slug}/preview/${type}/${encodeURIComponent(id)}`)
      .then((r) => live && setItems(r.metas.slice(0, SHOWN)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [visible, slug, type, id, version]);

  return (
    <div ref={ref} className="flex gap-1.5 overflow-x-auto scrollbar-none -mx-1 px-1 min-h-[90px] sm:min-h-[102px]">
      {items === null && !failed &&
        Array.from({ length: 8 }, (_, i) => <div key={i} className={`${POSTER} bg-gray-100 dark:bg-gray-800 animate-pulse`} />)}
      {failed && <p className="text-xs text-gray-400 self-center">{t('common.error')}</p>}
      {items?.length === 0 && <p className="text-xs text-gray-400 self-center">{t('home.empty')}</p>}
      {items?.map((m) =>
        m.poster ? (
          <img key={m.id} src={m.poster} alt={m.name} title={m.year ? `${m.name} (${m.year})` : m.name} loading="lazy" className={`${POSTER} object-cover bg-gray-100 dark:bg-gray-800`} />
        ) : (
          <div key={m.id} title={m.name} className={`${POSTER} bg-gray-100 dark:bg-gray-800 p-1 text-[10px] leading-tight text-gray-500 overflow-hidden`}>
            {m.name}
          </div>
        ),
      )}
    </div>
  );
}
