// The Nuvio profile whose "For you" rows the editor previews (remembered in this browser; empty = the server's
// default, the profile that asked last).
import { useSyncExternalStore } from 'react';

export interface ViewerOption { id: string; email?: string; profile: number; name?: string; preferred: boolean }

const KEY = 'myshelf.previewViewer';
const listeners = new Set<() => void>();

function read(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

let current = read();

export function setPreviewViewer(id: string): void {
  current = id;
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // private window: kept for this visit only
  }
  for (const l of listeners) l();
}

export function usePreviewViewer(): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export const viewerLabel = (v: ViewerOption) => [v.name ?? `#${v.profile}`, v.email].filter(Boolean).join(' · ');
