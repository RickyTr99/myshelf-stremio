// Who is working on a profile right now, so that the editor and an AI do not edit over each other. In memory only:
// AI clients are recorded on every tool call that names a profile (and when they save), open editors with unsaved
// changes report themselves while they check for saves made elsewhere. Both fade after a few minutes of silence.

/** An AI client counts as active this long after its last call on the profile. */
export const AI_ACTIVE_MS = 5 * 60_000;
/** An editor with unsaved changes counts as open this long after its last check (it checks every 30 s or sooner). */
export const EDITOR_DIRTY_MS = 90_000;

interface AiActivity { client: string; at: number; savedAt?: number }

const ai = new Map<string, AiActivity[]>();
const editors = new Map<string, number>();

/** An AI client used a profile (saved: it changed it). */
export function aiSeen(slug: string, client: string, saved = false, now = Date.now()): void {
  const list = (ai.get(slug) ?? []).filter((a) => a.client !== client && now - a.at < AI_ACTIVE_MS);
  const prev = ai.get(slug)?.find((a) => a.client === client);
  const savedAt = saved ? now : prev?.savedAt;
  list.unshift({ client, at: now, ...(savedAt ? { savedAt } : {}) });
  ai.set(slug, list.slice(0, 5));
}

export interface AiActive { client: string; at: number; savedAt?: number }

/** AI clients active on a profile, most recent first. */
export function aiActive(slug: string, now = Date.now()): AiActive[] {
  return (ai.get(slug) ?? []).filter((a) => now - a.at < AI_ACTIVE_MS);
}

/** The editor checked the profile; dirty: it has unsaved changes. */
export function editorSeen(slug: string, dirty: boolean, now = Date.now()): void {
  if (dirty) editors.set(slug, now);
  else editors.delete(slug);
}

/** An open editor has unsaved changes on this profile. */
export function editorDirty(slug: string, now = Date.now()): boolean {
  const at = editors.get(slug);
  return at !== undefined && now - at < EDITOR_DIRTY_MS;
}

/** Forget everything (tests; a profile deleted). */
export function forgetActivity(slug?: string): void {
  if (slug === undefined) {
    ai.clear();
    editors.clear();
  } else {
    ai.delete(slug);
    editors.delete(slug);
  }
}
