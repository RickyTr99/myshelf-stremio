// One shell for every popup: portal, backdrop, scroll lock, Esc, back button, exit animation. Children provide
// header, body and footer; as a function they receive `close`, the animated close for X and "Cancel" buttons
// (calling onClose directly skips the animation).
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Portal } from './Portal';
import { useCloseOnBack } from './useCloseOnBack';

const WIDTHS = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-lg', xl: 'max-w-2xl' };
// Open popups, innermost last: Esc closes only the one on top.
const open: object[] = [];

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
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [close, self]);

  return (
    <Portal>
      <div
        className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center px-2 sm:px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/50 dark:bg-black/70 backdrop-blur-md ${closing ? 'animate-overlayOut' : 'animate-overlayIn'}`}
        onClick={close}
      >
        <div
          role="dialog"
          aria-modal="true"
          onClick={(e) => e.stopPropagation()}
          className={`bg-white dark:bg-gray-900 rounded-[28px] shadow-[0_24px_80px_rgba(0,0,0,0.5)] ring-1 ring-black/5 dark:ring-white/[0.08] w-full ${WIDTHS[size]} max-h-full flex flex-col overflow-hidden ${closing ? 'animate-modalOut' : 'animate-modalIn'} ${className}`}
        >
          {typeof children === 'function' ? children({ close }) : children}
        </div>
      </div>
    </Portal>
  );
}
