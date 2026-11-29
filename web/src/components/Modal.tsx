// One shell for every popup: portal, backdrop, scroll lock, Esc, back button, exit animation. Children provide
// header, body and footer; as a function they receive `close`, the animated close for X and "Cancel" buttons
// (calling onClose directly skips the animation).
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Portal } from './Portal';
import { useCloseOnBack } from './useCloseOnBack';
import { pageScroller } from '../ui';

const WIDTHS = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-2xl', full: 'max-w-5xl' };
// Open popups, innermost last: Esc closes only the one on top.
const open: object[] = [];

// Where the last press happened: a popup grows out of the button that opened it.
let lastPress: { x: number; y: number; at: number } | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => (lastPress = { x: e.clientX, y: e.clientY, at: Date.now() }), { capture: true, passive: true });
}

export function Modal({
  size = 'md',
  onClose,
  className = '',
  children,
}: {
  size?: keyof typeof WIDTHS;
  onClose: () => void;
  className?: string;
  children: ReactNode | ((p: { close: () => void }) => ReactNode);
}) {
  const [closing, setClosing] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !lastPress || Date.now() - lastPress.at > 1000) return;
    const r = el.getBoundingClientRect();
    el.style.transformOrigin = `${lastPress.x - r.left}px ${lastPress.y - r.top}px`;
  }, []);

  const close = useCallback(() => {
    if (closing) return;
    setClosing(true);
    setTimeout(onClose, 150); // matches animate-modalOut
  }, [closing, onClose]);

  useCloseOnBack(close);

  const [self] = useState(() => ({}));
  useEffect(() => {
    open.push(self);
    return () => {
      open.splice(open.indexOf(self), 1);
    };
  }, [self]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open[open.length - 1] === self) close();
    };
    document.addEventListener('keydown', onKey);
    const locked = pageScroller() ?? document.body;
    const prev = locked.style.overflow;
    locked.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      locked.style.overflow = prev;
    };
  }, [close, self]);

  return (
    <Portal>
      <div
        className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center px-2 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/75 pointer-fine:bg-black/60 pointer-fine:backdrop-blur-[6px] ${closing ? 'animate-overlayOut' : 'animate-overlayIn'}`}
        onClick={close}
      >
        <div
          ref={box}
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.stopPropagation()}
          className={`key-float stagger-children rounded-[20px] w-full ${WIDTHS[size]} max-h-full flex flex-col overflow-hidden ${closing ? 'animate-modalOut' : 'animate-modalIn'} ${className}`}
        >
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      </div>
    </Portal>
  );
}
