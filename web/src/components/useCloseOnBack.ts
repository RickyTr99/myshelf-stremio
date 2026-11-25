// The back button (Android, iOS gesture, browser) closes the overlay on top instead of leaving the page: on a phone
// a popup fills the screen and looks like a page.
//
// Opening pushes a history entry on the same address; "back" consumes it and the overlay closes. Closing with X,
// Esc or the backdrop removes the entry with history.back(), otherwise the next "back" would do nothing.
//
// The entry copies React Router's state (key and index): for the router it is the same location and nothing
// remounts. `overlay` is an increasing number: stacked overlays each have their entry, and on popstate whoever is
// above the entry we landed on closes, also when a nested overlay closing itself caused the history.back().
import { useEffect, useRef } from 'react';

let lastId = 0;
// When an overlay replaces another in the same render, the back of the first and the push of the second would race
// (history.back() is async). The back waits one tick; if another overlay opened meanwhile, it takes the entry over.
let pendingBack: ReturnType<typeof setTimeout> | null = null;

const entry = (id: number) => ({ ...(window.history.state as object | null), overlay: id });

export function useCloseOnBack(onClose: () => void): void {
  const ref = useRef(onClose);
  ref.current = onClose;

  useEffect(() => {
    const id = ++lastId;
    let leftWithBack = false;

    if (pendingBack) {
      clearTimeout(pendingBack);
      pendingBack = null;
      window.history.replaceState(entry(id), '');
    } else {
      window.history.pushState(entry(id), '');
    }

    const onPopState = () => {
      const current = (window.history.state as { overlay?: number } | null)?.overlay;
      if (leftWithBack || (current != null && current >= id)) return;
      leftWithBack = true;
      ref.current();
    };
    window.addEventListener('popstate', onPopState);

    return () => {
      window.removeEventListener('popstate', onPopState);
      if (leftWithBack) return;
      pendingBack = setTimeout(() => {
        pendingBack = null;
        // A link inside the popup navigated elsewhere: the top entry is not ours any more.
        if ((window.history.state as { overlay?: number } | null)?.overlay === id) window.history.back();
      }, 0);
    };
  }, []);
}
