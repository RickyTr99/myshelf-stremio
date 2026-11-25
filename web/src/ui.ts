// Shared class strings and small browser helpers.

export const LABEL = 'text-xs font-semibold text-gray-500 dark:text-gray-400 mb-2 block uppercase tracking-wide';

export const INPUT =
  'w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-100 placeholder-gray-400 dark:placeholder-gray-500 rounded-lg px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-accent-600 transition-colors';

export const CARD = 'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl';

export const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-semibold bg-accent-600 hover:bg-accent-700 text-white disabled:opacity-50 transition-colors';

export const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50 transition-colors';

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
