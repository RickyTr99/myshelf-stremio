// Shared class strings and small browser helpers.

export const LABEL = 'text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2 block';

export const INPUT =
  'w-full bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-gray-800 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-400 transition-colors';

export const CARD = 'bg-white dark:bg-gray-900 border border-gray-200/70 dark:border-white/[0.06] rounded-3xl';

export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full text-sm font-semibold bg-accent-400 hover:bg-accent-300 text-gray-950 disabled:bg-gray-200 dark:disabled:bg-gray-800 disabled:text-gray-400 dark:disabled:text-gray-500 disabled:active:scale-100 transition-[background-color,color,transform] duration-300 active:scale-95';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 h-11 px-5 rounded-full text-sm font-semibold border border-gray-200 dark:border-white/10 text-gray-700 dark:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50 transition-[background-color,transform] duration-300 active:scale-95';

/** Round icon button without a background until hovered (row actions). */
export const BTN_GHOST =
  'inline-flex items-center justify-center shrink-0 w-10 h-10 rounded-full text-gray-400 dark:text-gray-500 hover:text-gray-800 dark:hover:text-gray-100 hover:bg-black/5 dark:hover:bg-white/[0.07] disabled:opacity-50 transition-colors';

/** Page title. */
export const H1 = 'font-display text-3xl sm:text-4xl font-semibold tracking-tight text-gray-900 dark:text-white';

export const CHIP = 'inline-flex items-center h-5 px-2 rounded-full text-[11px] font-semibold leading-none whitespace-nowrap';

/** Autofocus only with a precise pointer: on touch it would open the keyboard over half the screen. */
export const pointerFine = () => window.matchMedia('(pointer: fine)').matches;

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
