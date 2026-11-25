// Reload an open editor after MyShelf is upgraded. The browser keeps the old code in memory as long as the tab
// (or the installed app) stays open; /ui/version.json changes only when the built code changes. The check runs when
// the page comes back to the foreground after a while, and never reloads over unsaved work.

import { overlaysOpen } from './components/Portal';

const VERSION_URL = '/ui/version.json';
const MIN_HIDDEN_MS = 60_000;
const TEXT_FIELDS = 'input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=password]), textarea';

/** Pages with unsaved changes register here. */
const blockers = new Set<string>();
export function blockReload(id: string, on: boolean): void {
  if (on) blockers.add(id);
  else blockers.delete(id);
}

/** True when some page has unsaved changes. */
export const hasUnsaved = () => blockers.size > 0;

async function readVersion(): Promise<string | null> {
  try {
    const res = await fetch(VERSION_URL, { cache: 'no-store' });
    if (!res.ok) return null;
    return ((await res.json()) as { version?: string }).version ?? null;
  } catch {
    return null;
  }
}

function safeToReload(): boolean {
  if (hasUnsaved() || overlaysOpen() > 0) return false;
  for (const f of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TEXT_FIELDS)) {
    if (!f.disabled && f.value) return false;
  }
  return true;
}

export async function startAutoUpdate(): Promise<void> {
  const started = await readVersion();
  if (!started) return; // development, or offline: nothing to compare with
  let hiddenSince = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      hiddenSince = Date.now();
      return;
    }
    const away = hiddenSince ? Date.now() - hiddenSince : 0;
    hiddenSince = 0;
    if (away < MIN_HIDDEN_MS) return;
    const v = await readVersion();
    if (v && v !== started && safeToReload()) window.location.reload();
  });
}
