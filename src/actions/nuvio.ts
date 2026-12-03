// "Send to Nuvio", shared by the editor API and MCP: one push per profile at a time, its progress readable meanwhile.
import { buildCollections } from '../addon/manifest.ts';
import { NuvioError, nuvioAccounts, nuvioPush, nuvioUnshare, type PushProgress, type PushResult } from '../nuvio.ts';
import { loadProfile } from '../profile/store.ts';
import { forYouResult, refreshForYou } from '../foryou/index.ts';
import { viewerFor } from '../foryou/viewers.ts';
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

/**
 * Push the saved profile (addon, collections, home order) to the given Nuvio profiles; waits for the end.
 * `unshare`: first give the chosen profiles that use profile 1's addons their own copy, so they get their own
 * "For you" rows (a profile whose separation fails is still sent, as shared, with the error).
 */
export async function sendToNuvio(slug: string, rawTargets: unknown, base: string, opts: { unshare?: boolean } = {}) {
  const sp = requireProfile(slug);
  const lp = loadProfile(sp.token)!;
  const targets = parseTargets(rawTargets);
  if (pushing.has(sp.slug)) throw new ActionError('busy', 'busy');
  pushing.set(sp.slug, { done: 0, total: 0 });
  let results: PushResult[];
  const unshareErrors = new Map<string, string>();
  try {
    if (opts.unshare) {
      const byAccount = new Map<string, number[]>();
      for (const t of targets) byAccount.set(t.account, [...(byAccount.get(t.account) ?? []), t.profile]);
      await Promise.all([...byAccount].map(async ([account, profiles]) => {
        try {
          for (const r of await nuvioUnshare(account, profiles)) if (!r.ok) unshareErrors.set(`${account}:${r.profile}`, r.error ?? 'error');
        } catch (e) {
          const msg = e instanceof NuvioError && e.code === 'auth' ? 'auth' : (e as Error).message;
          for (const p of profiles) unshareErrors.set(`${account}:${p}`, msg);
        }
      }));
    }
    results = await nuvioPush(lp, targets, base, (pr) => pushing.set(sp.slug, pr));
  } finally {
    pushing.delete(sp.slug);
  }
  results = results.map((r) => {
    const err = unshareErrors.get(`${r.account}:${r.profile}`);
    return err && r.ok ? { ...r, unshareError: err } : r;
  });
  // "For you" picks of profiles that just got their own URL, computed before answering: the app asks for the rows
  // as soon as the profile is opened, and an empty first answer would stay in its cache.
  if (lp.catalogs.some((c) => c.source.kind === 'foryou')) {
    for (const r of results) {
      if (!r.ok || !r.personal) continue;
      const v = viewerFor(r.account, r.profile);
      if (!forYouResult(v)) await refreshForYou(v);
    }
  }
  if (results.some((r) => r.ok)) recordCollectionsServed(sp.slug, collectionsHash(buildCollections(lp)));
  return results;
}
