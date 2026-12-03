// First posters of a catalog, loaded when the row scrolls into view (a home has dozens of rows). With `draft` the
// row is previewed as edited (not saved yet): the server resolves it from the editor's draft catalogs.
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, api, type CatalogDef, type Kind, type PreviewItem } from '../api';
import { reasonText, useI18n } from '../i18n';
import { usePreviewViewer } from '../viewer';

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
  // "For you" rows as the chosen Nuvio profile sees them (ignored by other rows).
  const viewer = usePreviewViewer();

  useDragScroll(ref, size === 'small');
  useEdgeFade(ref);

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
        ? api<{ metas: PreviewItem[] }>(`/profiles/${slug}/preview`, { method: 'POST', body: { catalogs: JSON.parse(draftKey), type, id, ...(viewer ? { viewer } : {}) } })
        // Version and nonce in the URL: the answer is cached by the browser, a saved change or a refresh must skip it.
        : api<{ metas: PreviewItem[] }>(`/profiles/${slug}/preview/${type}/${encodeURIComponent(id)}?v=${version}-${nonce ?? 0}${viewer ? `&viewer=${encodeURIComponent(viewer)}` : ''}`);
      req
        .then((r) => live && setItems(r.metas.slice(0, SHOWN)))
        .catch((e) => live && setError(e instanceof ApiError && e.status === 422 ? reasonText(t, e.message) : t('common.error')));
    }, delay);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [visible, slug, type, id, version, draftKey, delay, t, nonce, viewer]);

  // Home rows scroll inside the card's padding (ml-1: same inset on both sides).
  return (
    <div ref={ref} className={`fade-x flex overflow-x-auto select-none [@media(hover:hover)]:cursor-grab data-[dragging]:cursor-grabbing data-[dragging]:*:pointer-events-none ${size === 'large' ? 'ml-1 gap-3 pt-2 pb-4 -mt-2 -mb-4 min-h-[146px] sm:min-h-[180px] lg:min-h-[204px]' : '-mx-2 px-2 gap-1.5 min-h-[90px] sm:min-h-[102px]'}`}>
      {items === null && !error &&
        Array.from({ length: 8 }, (_, i) => <div key={i} className={`${poster} bg-gray-100 dark:bg-gray-800 animate-pulse`} />)}
      {error && <p className="text-xs text-gray-400 self-center">{error}</p>}
      {items?.length === 0 && <p className="text-xs text-gray-400 self-center">{t('home.empty')}</p>}
      {items?.map((m) => (
        // Opens the title's details page (not inside the editor popups: a draft has no saved details yet).
        <Link key={m.id} draggable={false} to={`/search?type=${type}&id=${encodeURIComponent(m.id)}`} className={`lift shrink-0 rounded-xl animate-fadeIn`} title={m.year ? `${m.name} (${m.year})` : m.name} tabIndex={draft ? -1 : undefined} onClick={draft ? (e) => e.preventDefault() : undefined}>
          {m.poster ? (
            <img src={m.poster} alt={m.name} loading="lazy" draggable={false} className={`${poster} object-cover bg-gray-100 dark:bg-gray-800`} />
          ) : (
            <div className={`${poster} bg-gray-100 dark:bg-gray-800 p-2 text-[11px] leading-tight text-gray-500 overflow-hidden`}>{m.name}</div>
          )}
        </Link>
      ))}
    </div>
  );
}

/**
 * A mouse has no horizontal swipe and the strip has no scrollbar: drag it sideways (it glides on after a flick, a drag
 * doesn't select text or open the poster under it), and in popups (`wheel`) the vertical wheel scrolls it too, eased,
 * until it reaches an end.
 */
/** Soft fade on the sides of a horizontal scroller, only where there is more to scroll (`.fade-x` in index.css). */
export function useEdgeFade(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const rest = el.scrollWidth - el.clientWidth - el.scrollLeft;
      el.style.setProperty('--fade-l', `${Math.min(Math.max(el.scrollLeft, 0), 24)}px`);
      el.style.setProperty('--fade-r', `${Math.min(Math.max(rest, 0), 24)}px`);
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true });
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
      mo.disconnect();
    };
  }, [ref]);
}

export function useDragScroll(ref: React.RefObject<HTMLDivElement | null>, wheel: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    let drag: { x: number; left: number; lastX: number; lastT: number; v: number } | null = null;
    let moved = false;
    let target = 0; // wheel: where the eased scroll is heading
    const stop = () => cancelAnimationFrame(raf);
    const max = () => el.scrollWidth - el.clientWidth;

    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      e.preventDefault(); // no text/image selection, no native image drag
      stop();
      drag = { x: e.clientX, left: el.scrollLeft, lastX: e.clientX, lastT: e.timeStamp, v: 0 };
      moved = false;
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!moved && Math.abs(dx) < 4) return;
      if (!moved) {
        moved = true;
        el.dataset.dragging = '';
      }
      const dt = Math.max(1, e.timeStamp - drag.lastT);
      drag.v = 0.8 * ((drag.lastX - e.clientX) / dt) + 0.2 * drag.v; // px/ms, smoothed
      drag.lastX = e.clientX;
      drag.lastT = e.timeStamp;
      el.scrollLeft = drag.left - dx;
    };
    const up = (e: PointerEvent) => {
      if (!drag) return;
      let v = e.timeStamp - drag.lastT > 80 ? 0 : drag.v;
      drag = null;
      delete el.dataset.dragging;
      // Glide on, slowing down.
      let last = performance.now();
      const glide = (now: number) => {
        const dt = now - last;
        last = now;
        el.scrollLeft += v * dt;
        v *= Math.pow(0.995, dt);
        if (Math.abs(v) > 0.02 && el.scrollLeft > 0 && el.scrollLeft < max()) raf = requestAnimationFrame(glide);
      };
      if (Math.abs(v) > 0.1) raf = requestAnimationFrame(glide);
    };
    // A click that ends a drag isn't a click on the poster.
    const click = (e: MouseEvent) => {
      if (!moved) return;
      e.preventDefault();
      e.stopPropagation();
      moved = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const m = max();
      const from = raf ? target : el.scrollLeft;
      if (m <= 0 || (e.deltaY < 0 && from <= 0) || (e.deltaY > 0 && from >= m - 1)) return;
      e.preventDefault();
      const step = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
      target = Math.min(m, Math.max(0, from + step));
      stop();
      const ease = () => {
        const d = target - el.scrollLeft;
        if (Math.abs(d) < 0.5) {
          el.scrollLeft = target;
          raf = 0;
          return;
        }
        el.scrollLeft += d * 0.2;
        raf = requestAnimationFrame(ease);
      };
      raf = requestAnimationFrame(ease);
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    el.addEventListener('click', click, true);
    if (wheel) el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stop();
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.removeEventListener('click', click, true);
      el.removeEventListener('wheel', onWheel);
    };
  }, [ref, wheel]);
}
