// Small "i" next to a label: the longer explanation opens in a popup on hover (mouse) or on tap (touch), so the page
// itself keeps only short labels.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const WIDTH = 272;

export function InfoTip({ children, label = 'Info', className = '' }: { children: ReactNode; label?: string; className?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  // Opened by a click/tap: stays open until a click elsewhere (hover leaving doesn't close it).
  const pinned = useRef(false);
  const [pos, setPos] = useState<{ left: number; top: number; above: boolean; max: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);

  // Below the "i" if it fits, else on the side with more room; never past the screen (long texts scroll inside).
  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const left = Math.min(Math.max(8, r.left + r.width / 2 - 24), window.innerWidth - WIDTH - 8);
    const h = pop.current?.firstElementChild?.scrollHeight ?? 160;
    const below = window.innerHeight - r.bottom - 16;
    const room = r.top - 16;
    const above = h > below && room > below;
    setPos({ left, top: above ? r.top - 8 : r.bottom + 8, above, max: Math.max(120, above ? room : below) });
  }, []);

  const show = () => {
    window.clearTimeout(timer.current);
    place();
    setOpen(true);
  };
  const hide = () => {
    if (pinned.current) return;
    timer.current = window.setTimeout(() => setOpen(false), 120);
  };

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = () => {
      pinned.current = false;
      setOpen(false);
    };
    const onDown = (e: Event) => {
      const t = e.target as Node;
      if (!btn.current?.contains(t) && !pop.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    // Scrolling the page closes it; scrolling a long text inside it doesn't.
    const onScroll = (e: Event) => !pop.current?.contains(e.target as Node) && close();
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show()}
        onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
        onClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
          if (open && pinned.current) {
            pinned.current = false;
            setOpen(false);
          } else {
            pinned.current = true;
            show();
          }
        }}
        className={`relative inline-flex items-center justify-center shrink-0 w-[18px] h-[18px] rounded-full border border-gray-300 dark:border-gray-600 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white hover:border-gray-500 font-serif italic text-[11px] font-semibold leading-none align-middle transition-colors before:absolute before:-inset-3 before:content-[''] ${className}`}
      >
        i
      </button>
      {open && pos &&
        createPortal(
          <div
            ref={pop}
            id={id}
            role="tooltip"
            onPointerEnter={() => window.clearTimeout(timer.current)}
            onPointerLeave={(e) => e.pointerType === 'mouse' && hide()}
            style={{ left: pos.left, top: pos.top, width: WIDTH, transform: pos.above ? 'translateY(-100%)' : undefined }}
            className="fixed z-[70]"
          >
            <div style={{ maxHeight: pos.max }} className="overflow-y-auto overscroll-contain px-3.5 py-3 rounded-2xl bg-white dark:bg-gray-800 border border-gray-200 dark:border-white/[0.08] shadow-[0_16px_40px_rgba(0,0,0,0.35)] text-[13px] leading-relaxed text-gray-700 dark:text-gray-200 animate-popIn normal-case tracking-normal font-normal not-italic text-left">
              {children}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
