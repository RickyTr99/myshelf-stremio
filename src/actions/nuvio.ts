// "Send to Nuvio", shared by the editor API and MCP: one push per profile at a time, its progress readable meanwhile.
import { buildCollections } from '../addon/manifest.ts';
import { nuvioAccounts, nuvioPush, type PushProgress } from '../nuvio.ts';
import { loadProfile } from '../profile/store.ts';
import { collectionsHash, recordCollectionsServed } from '../status.ts';
import { ActionError } from './errors.ts';
import { requireProfile } from './profiles.ts';

export interface NuvioTarget { account: string; profile: number }

const pushing = new Map<string, PushProgress>();

/** Progress of the push in course for a profile ({} when none). */
export function pushProgress(slug: string): PushProgress | Record<string, never> {
  return pushing.get(slug) ?? {};
}

/** Linked accounts and Nuvio profile numbers (1-6), without repeats; anything else is `invalid`. */
export function parseTargets(raw: unknown): NuvioTarget[] {
  const ids = new Set(nuvioAccounts().map((a) => a.id));
  if (!Array.isArray(raw) || !raw.length || raw.length > 60) throw new ActionError('invalid', 'targets');
  const targets: NuvioTarget[] = [];
  for (const t of raw as Array<{ account?: unknown; profile?: unknown }>) {
    if (typeof t?.account !== 'string' || !ids.has(t.account) || !Number.isInteger(t.profile) || (t.profile as number) < 1 || (t.profile as number) > 6) {
      throw new ActionError('invalid', 'targets');
    }
    if (!targets.some((x) => x.account === t.account && x.profile === t.profile)) targets.push({ account: t.account, profile: t.profile as number });
  }
  return targets;
}

/** Push the saved profile (addon, collections, home order) to the given Nuvio profiles; waits for the end. */
export async function sendToNuvio(slug: string, rawTargets: unknown, base: string) {
  const sp = requireProfile(slug);
  const lp = loadProfile(sp.token)!;
  const targets = parseTargets(rawTargets);
  if (pushing.has(sp.slug)) throw new ActionError('busy', 'busy');
  pushing.set(sp.slug, { done: 0, total: 0 });
  let results;
  try {
    results = await nuvioPush(lp, targets, base, (pr) => pushing.set(sp.slug, pr));
  } finally {
    pushing.delete(sp.slug);
  }
  if (results.some((r) => r.ok)) recordCollectionsServed(sp.slug, collectionsHash(buildCollections(lp)));
  return results;
}
