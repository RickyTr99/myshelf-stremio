// Shared class strings and small browser helpers.

export const LABEL = 'text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2 block';

export const INPUT =
  'well w-full border-0 text-gray-800 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-lg px-3.5 py-2.5 text-sm transition-shadow';

export const CARD = 'key rounded-2xl';

export const BTN_PRIMARY =
  'btn-main inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg text-[13.5px] font-medium transition-[background-color,transform] duration-150 active:translate-y-px disabled:active:translate-y-0';

export const BTN_SECONDARY =
  'btn-key inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg text-[13.5px] font-medium text-gray-700 dark:text-gray-100 disabled:opacity-50 transition-[background-color,box-shadow,transform] duration-150 active:translate-y-px';

/** Square icon button with the key surface (row actions that stay visible). */
export const BTN_ICON =
  'btn-key inline-flex items-center justify-center shrink-0 w-9 h-9 rounded-lg text-gray-200 disabled:opacity-50 transition-[background-color,box-shadow,transform] duration-150 active:translate-y-px [&_svg]:shrink-0';

/** Round icon button without a background until hovered (row actions). */
export const BTN_GHOST =
  'press inline-flex items-center justify-center shrink-0 w-9 h-9 rounded-lg text-gray-400 dark:text-gray-500 hover:text-gray-800 dark:hover:text-gray-100 hover:bg-black/5 dark:hover:bg-white/[0.06] disabled:opacity-50';

/** Page title. */
export const H1 = 'font-display text-[2rem] leading-tight sm:text-5xl font-normal tracking-[0.004em] text-gray-900 dark:text-white';

export const CHIP = 'inline-flex items-center h-5 px-1.5 rounded-md text-[11px] font-medium leading-none whitespace-nowrap';

/**
 * The element the page scrolls in: #root on touch screens (index.css, so Android draws no viewport scrollbar), null
 * where the viewport itself scrolls.
 */
export function pageScroller(): HTMLElement | null {
  const root = document.getElementById('root');
  return root && getComputedStyle(root).overflowY !== 'visible' ? root : null;
}

/** How far the page is scrolled, wherever it scrolls. */
export function pageScrollTop(): number {
  return pageScroller()?.scrollTop ?? window.scrollY;
}

/**
 * navigator.clipboard is missing in old webviews and on pages not served over https (a LAN address): fall back to
 * an off-screen field. Returns false when nothing was copied, so the caller doesn't claim "copied".
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.cssText = 'position:fixed;top:0;opacity:0';
      document.body.appendChild(field);
      field.select();
      field.setSelectionRange(0, text.length); // iOS ignores select() alone
      const ok = document.execCommand('copy');
      document.body.removeChild(field);
      return ok;
    } catch {
      return false;
    }
  }
}
