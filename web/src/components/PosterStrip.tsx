// First posters of a catalog, loaded when the row scrolls into view (a home has dozens of rows). With `draft` the
// row is previewed as edited (not saved yet): the server resolves it from the editor's draft catalogs.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, type CatalogDef, type Kind, type PreviewItem } from '../api';
import { reasonText, useI18n } from '../i18n';

const SHOWN = 12;
const POSTER = 'shrink-0 aspect-[2/3] rounded-xl';
const SIZE = { large: 'w-[92px] sm:w-[116px] lg:w-[132px]', small: 'w-[60px] sm:w-[68px]' };

export function PosterStrip({
  slug,
  type,
  id,
  version,
  draft,
  delay = 0,
  eager = false,
  nonce = 0,
  size = 'large',
}: {
  slug: string;
  type: Kind;
  id: string;
  /** Changes when the saved profile changes. */
  version: number | string;
  draft?: CatalogDef[];
  /** Wait before loading (ms): the editor previews while typing. */
  delay?: number;
  /** Load at once (inside a popup, whose scroll area the viewport observer can't see into). */
  eager?: boolean;
  /** Changes to reload (after a refresh). */
  nonce?: number;
  /** Home rows: large; previews inside popups: small. */
  size?: 'large' | 'small';
}) {
  const poster = `${POSTER} ${SIZE[size]}`;
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(eager);
  const [items, setItems] = useState<PreviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draftKey = draft ? JSON.stringify(draft) : '';

  useEffect(() => {
    const el = ref.current;
    if (!el || eager) return;
    const io = new IntersectionObserver(([e]) => e?.isIntersecting && setVisible(true), { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [eager]);

  useEffect(() => {
    if (!visible) return;
    let live = true;
    setItems(null);
    setError(null);
    const timer = setTimeout(() => {
      const req = draftKey
        ? api<{ metas: PreviewItem[] }>(`/profiles/${slug}/preview`, { method: 'POST', body: { catalogs: JSON.parse(draftKey), type, id } })
        : api<{ metas: PreviewItem[] }>(`/profiles/${slug}/preview/${type}/${encodeURIComponent(id)}`);
      req
        .then((r) => live && setItems(r.metas.slice(0, SHOWN)))
        .catch((e) => live && setError(e instanceof ApiError && e.status === 422 ? reasonText(t, e.message) : t('common.error')));
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [visible, slug, type, id, version, draftKey, delay, t, nonce]);

  return (
    <div ref={ref} className={`flex overflow-x-auto scrollbar-none -mx-2 px-2 ${size === 'large' ? 'gap-3 pt-2 pb-4 -mt-2 -mb-4 min-h-[146px] sm:min-h-[180px] lg:min-h-[204px]' : 'gap-1.5 min-h-[90px] sm:min-h-[102px]'}`}>
      {items === null && !error &&
        Array.from({ length: 8 }, (_, i) => <div key={i} className={`${poster} bg-gray-100 dark:bg-gray-800 animate-pulse`} />)}
      {error && <p className="text-xs text-gray-400 self-center">{error}</p>}
      {items?.length === 0 && <p className="text-xs text-gray-400 self-center">{t('home.empty')}</p>}
      {items?.map((m) => (
        // Opens the title's details page (not inside the editor popups: a draft has no saved details yet).
        <Link key={m.id} to={`/details?type=${type}&id=${encodeURIComponent(m.id)}`} className={`lift shrink-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 ring-accent-400 animate-fadeIn`} title={m.year ? `${m.name} (${m.year})` : m.name} tabIndex={draft ? -1 : undefined} onClick={draft ? (e) => e.preventDefault() : undefined}>
          {m.poster ? (
            <img src={m.poster} alt={m.name} loading="lazy" className={`${poster} object-cover bg-gray-100 dark:bg-gray-800`} />
          ) : (
            <div className={`${poster} bg-gray-100 dark:bg-gray-800 p-2 text-[11px] leading-tight text-gray-500 overflow-hidden`}>{m.name}</div>
          )}
        </Link>
      ))}
    </div>
  );
}
