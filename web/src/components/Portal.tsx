// Every full-page overlay goes through here, so this is where we know whether one is open (update.ts must not
// reload under it).
import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

let open = 0;
export const overlaysOpen = () => open;

/**
 * Mounts its children at the end of <body>, outside <main>. Inside <main> (a stacking context) an overlay stays
 * under the mobile bottom nav whatever its z-index, and its bottom buttons can't be tapped.
 */
export function Portal({ children }: { children: ReactNode }) {
  useEffect(() => {
    open++;
    return () => {
      open--;
    };
  }, []);
  return createPortal(children, document.body);
}
