// Nuvio account link: sends a profile to the user's Nuvio profiles through Nuvio's public sync API
// (https://nuvio.tv/docs/server-api): installs the addon, writes the collections and the home order (rows and
// collections, saved in Nuvio's cloud and used by the TV, phone and desktop apps).
// Only MyShelf's own entries are replaced: other addons, collections made in Nuvio and their rows stay where they are.
// The Nuvio password is sent to Nuvio once; only the session (refresh token) is kept, in the settings table.
import { applyCovers, folderCoversQuick } from './addon/covers.ts';
import { addonId, buildCollections, buildManifest } from './addon/manifest.ts';
import { deleteSetting, getSetting, setSetting } from './db.ts';
import { USER_AGENT, readBody } from './http.ts';
import { log } from './log.ts';
import { installUrl, type LoadedProfile } from './profile/store.ts';
import type { NuvioCollection } from './types.ts';

export const NUVIO_SERVER = 'https://api.nuvio.tv';
/** Publishable key that Nuvio publishes for third-party clients (nuvio.tv/docs/server-api): public, not a secret. */
export const NUVIO_KEY = 'sb_publishable_1Clq8rlTVACkdcZuqr6_AD__xUUC_EN';
/** Home order shared by Nuvio's TV, phone and desktop apps. */
const HOME_PLATFORM = 'home_catalog_shared';
/** Profiles the current Nuvio apps support. */
const MAX_PROFILES = 6;

const SESSION = 'nuvio.session';
const SERVER = 'nuvio.server';
const KEY = 'nuvio.key';
const targetsKey = (slug: string) => `nuvio.targets.${slug}`;
const pushedKey = (slug: string) => `nuvio.pushed.${slug}`;

interface Session { email: string; access: string; refresh: string; expires: number }

export class NuvioError extends Error {
  /** `auth`: the session is gone (log in again); `invalid`: wrong email or password; `api`: Nuvio refused or is down. */
  readonly code: 'auth' | 'invalid' | 'api';
  constructor(code: 'auth' | 'invalid' | 'api', message: string) {
    super(message);
    this.code = code;
  }
}

export const nuvioServer = () => (getSetting(SERVER) || NUVIO_SERVER).replace(/\/+$/, '');
const nuvioKey = () => getSetting(KEY) || NUVIO_KEY;

function readSession(): Session | undefined {
  try {
    const s = JSON.parse(getSetting(SESSION) ?? 'null') as Session | null;
    return s?.refresh ? s : undefined;
  } catch {
    return undefined;
  }
}

function saveSession(email: string, r: { access_token: string; refresh_token: string; expires_in?: number }): Session {
  const s: Session = { email, access: r.access_token, refresh: r.refresh_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000 };
  setSetting(SESSION, JSON.stringify(s));
  return s;
}

async function call(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<Response> {
  try {
    return await fetch(`${nuvioServer()}${path}`, {
      method: init.method ?? 'POST',
      headers: {
        'User-Agent': USER_AGENT,
        apikey: nuvioKey(),
        ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    throw new NuvioError('api', `Nuvio unreachable: ${(e as Error).message}`);
  }
}

async function json<T>(res: Response): Promise<T> {
  const text = (await readBody(res)).toString('utf8');
  return (text ? JSON.parse(text) : null) as T;
}

async function errorText(res: Response): Promise<string> {
  try {
    const body = await json<{ message?: string; msg?: string; error_description?: string } | null>(res);
    return body?.message || body?.msg || body?.error_description || `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/** Log in to Nuvio. Server and key: empty = Nuvio's own (a self-hosted Nuvio server has its own). */
export async function nuvioLink(email: string, password: string, server?: string, key?: string): Promise<{ email: string }> {
  if (server !== undefined) server ? setSetting(SERVER, server) : deleteSetting(SERVER);
  if (key !== undefined) key ? setSetting(KEY, key) : deleteSetting(KEY);
  const res = await call('/auth/v1/token?grant_type=password', { body: { email, password } });
  if (res.status === 400 || res.status === 401) {
    await res.body?.cancel();
    throw new NuvioError('invalid', 'wrong email or password');
  }
  if (!res.ok) throw new NuvioError('api', await errorText(res));
  const s = saveSession(email, await json(res));
  log.info('Nuvio account linked');
  return { email: s.email };
}

export async function nuvioUnlink(): Promise<void> {
  const s = readSession();
  deleteSetting(SESSION);
  if (s) await call('/auth/v1/logout', { token: s.access }).then((r) => r.body?.cancel(), () => undefined);
  log.info('Nuvio account unlinked');
}

export function nuvioStatus() {
  const s = readSession();
  return {
    linked: Boolean(s),
    ...(s ? { email: s.email } : {}),
    server: getSetting(SERVER) ?? '',
    customKey: Boolean(getSetting(KEY)),
  };
}

/** A valid access token, refreshed when about to expire (the refresh token changes at every refresh). */
async function accessToken(): Promise<string> {
  const s = readSession();
  if (!s) throw new NuvioError('auth', 'Nuvio not linked');
  if (s.expires - Date.now() > 60_000) return s.access;
  const res = await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: s.refresh } });
  if (res.status === 400 || res.status === 401) {
    await res.body?.cancel();
    deleteSetting(SESSION);
    throw new NuvioError('auth', 'Nuvio session expired');
  }
  if (!res.ok) throw new NuvioError('api', await errorText(res));
  return saveSession(s.email, await json(res)).access;
}

async function rpc<T>(name: string, body: unknown): Promise<T> {
  const res = await call(`/rest/v1/rpc/${name}`, { token: await accessToken(), body });
  if (res.status === 401) {
    await res.body?.cancel();
    throw new NuvioError('auth', 'Nuvio session expired');
  }
  if (!res.ok) throw new NuvioError('api', `${name}: ${await errorText(res)}`);
  return json<T>(res);
}

async function restGet<T>(path: string): Promise<T> {
  const res = await call(`/rest/v1/${path}`, { method: 'GET', token: await accessToken() });
  if (!res.ok) throw new NuvioError('api', `${path.split('?')[0]}: ${await errorText(res)}`);
  return json<T>(res);
}

export interface NuvioProfile { index: number; name: string; color?: string; sharedAddons: boolean }

export async function nuvioProfiles(): Promise<NuvioProfile[]> {
  const rows = await rpc<Array<{ profile_index: number; name: string; avatar_color_hex?: string; uses_primary_addons?: boolean }>>('sync_pull_profiles', {});
  return (rows ?? [])
    .filter((r) => r.profile_index >= 1 && r.profile_index <= MAX_PROFILES)
    .sort((a, b) => a.profile_index - b.profile_index)
    .map((r) => ({ index: r.profile_index, name: r.name, ...(r.avatar_color_hex ? { color: r.avatar_color_hex } : {}), sharedAddons: r.profile_index > 1 && Boolean(r.uses_primary_addons) }));
}

// ---- Merging (pure, tested) ----

export interface NuvioAddon { url: string; name?: string | null; enabled?: boolean; sort_order?: number }

/** The profile's addons with MyShelf added at the end if missing (found by its token in the URL). `undefined`: no change. */
export function mergeAddons(existing: NuvioAddon[], manifestUrl: string, token: string): NuvioAddon[] | undefined {
  const sorted = [...existing].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const mine = sorted.find((a) => a.url.includes(`/${token}/manifest.json`));
  if (mine && mine.enabled !== false) return undefined;
  const out = sorted.map((a, i) => ({ url: a.url, name: a.name ?? null, enabled: a === mine ? true : a.enabled !== false, sort_order: i }));
  if (!mine) out.push({ url: manifestUrl, name: 'MyShelf', enabled: true, sort_order: out.length });
  return out;
}

const fromAddon = (c: NuvioCollection, id: string) =>
  c.folders?.length > 0 && c.folders.every((f) => f.catalogSources?.length > 0 && f.catalogSources.every((s) => s.addonId === id));

/**
 * Collections with MyShelf's replaced: same ID, or made only of this addon's catalogs (one removed from the profile).
 * Ours go where the first of them was (at the start the first time); the others keep their order.
 */
export function mergeCollections(existing: NuvioCollection[], ours: NuvioCollection[], ourAddonId: string): { collections: NuvioCollection[]; removed: string[] } {
  const ids = new Set(ours.map((c) => c.id));
  const isOurs = (c: NuvioCollection) => ids.has(c.id) || fromAddon(c, ourAddonId);
  const first = existing.findIndex(isOurs);
  const others = existing.filter((c) => !isOurs(c));
  const at = first < 0 ? 0 : existing.slice(0, first).filter((c) => !isOurs(c)).length;
  return {
    collections: [...others.slice(0, at), ...ours, ...others.slice(at)],
    removed: existing.filter((c) => isOurs(c) && !ids.has(c.id)).map((c) => c.id),
  };
}

export interface HomeItem {
  addon_id: string;
  type: string;
  catalog_id: string;
  enabled: boolean;
  order: number;
  custom_title: string;
  is_collection: boolean;
  collection_id: string;
  key?: string;
  [k: string]: unknown;
}

const rowItem = (addon: string, type: string, id: string): HomeItem => ({
  addon_id: addon, type, catalog_id: id, enabled: true, order: 0, custom_title: '', is_collection: false, collection_id: '', key: `${addon}:${type}:${id}`,
});
const collectionItem = (id: string): HomeItem => ({
  addon_id: '', type: '', catalog_id: '', enabled: true, order: 0, custom_title: '', is_collection: true, collection_id: id, key: `collection_${id}`,
});

/**
 * Home order with MyShelf's entries as in the profile: pinned collections at the top, then the home rows where
 * MyShelf's rows were (right after the pinned ones the first time), then the other collections. Entries of other
 * addons and of collections made in Nuvio keep their order; the settings' other fields are kept.
 */
export function mergeHomeOrder(
  settings: Record<string, unknown> | null | undefined,
  ours: { addonId: string; rows: Array<{ type: string; id: string }>; collections: Array<{ id: string; pinned: boolean }>; removed: string[] },
): Record<string, unknown> {
  const items = (Array.isArray(settings?.items) ? (settings.items as HomeItem[]) : []).slice().sort((a, b) => a.order - b.order);
  const colIds = new Set([...ours.collections.map((c) => c.id), ...ours.removed]);
  const isOurs = (it: HomeItem) => (it.is_collection ? colIds.has(it.collection_id) : it.addon_id === ours.addonId);
  const firstRow = items.findIndex((it) => !it.is_collection && it.addon_id === ours.addonId);
  const others = items.filter((it) => !isOurs(it));
  const at = firstRow < 0 ? 0 : items.slice(0, firstRow).filter((it) => !isOurs(it)).length;
  const next = [
    ...ours.collections.filter((c) => c.pinned).map((c) => collectionItem(c.id)),
    ...others.slice(0, at),
    ...ours.rows.map((r) => rowItem(ours.addonId, r.type, r.id)),
    ...ours.collections.filter((c) => !c.pinned).map((c) => collectionItem(c.id)),
    ...others.slice(at),
  ].map((it, i) => ({ ...it, order: i }));
  return { ...(settings ?? {}), items: next };
}

// ---- Push ----

export interface PushResult {
  index: number;
  ok: boolean;
  /** Addon: added, already there, or not touched (the profile uses profile 1's addons and it's missing there). */
  addon?: 'added' | 'present' | 'shared_missing';
  collections?: number;
  rows?: number;
  error?: string;
}

/** Nuvio profiles chosen for a MyShelf profile, and the last push. */
export function nuvioTargets(slug: string): { targets: number[]; pushed?: { at: number; results: PushResult[] } } {
  const parse = <T>(k: string): T | undefined => {
    try {
      return JSON.parse(getSetting(k) ?? 'null') ?? undefined;
    } catch {
      return undefined;
    }
  };
  return { targets: parse<number[]>(targetsKey(slug)) ?? [], ...(parse(pushedKey(slug)) ? { pushed: parse(pushedKey(slug)) } : {}) };
}

/** Send a profile to the given Nuvio profiles. `base`: public address of this server (addon URL, covers). */
export async function nuvioPush(p: LoadedProfile, profiles: number[], base: string): Promise<PushResult[]> {
  const list = await nuvioProfiles();
  const ourId = addonId(p);
  const manifestUrl = installUrl(p.token, base);
  const ours = applyCovers(buildCollections(p), await folderCoversQuick(p), base);
  const rows = buildManifest(p).catalogs
    .filter((c) => c.showInHome !== false && !c.extraRequired?.length)
    .map((c) => ({ type: c.type, id: c.id }));
  setSetting(targetsKey(p.slug), JSON.stringify(profiles));

  const results: PushResult[] = [];
  for (const index of profiles) {
    const np = list.find((x) => x.index === index);
    if (!np) {
      results.push({ index, ok: false, error: 'profile not found' });
      continue;
    }
    try {
      // Addons of a profile that shares profile 1's are read from profile 1: not changed from here.
      const addonProfile = np.sharedAddons ? 1 : index;
      const addons = await restGet<NuvioAddon[]>(`addons?select=url,name,enabled,sort_order&profile_id=eq.${addonProfile}&order=sort_order`);
      const nextAddons = mergeAddons(addons ?? [], manifestUrl, p.token);
      let addon: PushResult['addon'] = 'present';
      if (nextAddons && np.sharedAddons) addon = 'shared_missing';
      else if (nextAddons) {
        await rpc('sync_push_addons', { p_profile_id: index, p_addons: nextAddons });
        addon = 'added';
      }

      const cur = (await rpc<Array<{ collections_json?: unknown }>>('sync_pull_collections', { p_profile_id: index }))?.[0];
      const existing = Array.isArray(cur?.collections_json) ? (cur.collections_json as NuvioCollection[]) : [];
      const merged = mergeCollections(existing, ours, ourId);
      await rpc('sync_push_collections', { p_profile_id: index, p_collections_json: merged.collections });

      const home = (await rpc<Array<{ settings_json?: Record<string, unknown> }>>('sync_pull_home_catalog_settings', { p_profile_id: index, p_platform: HOME_PLATFORM }))?.[0];
      const settings = mergeHomeOrder(home?.settings_json, {
        addonId: ourId,
        rows,
        collections: ours.map((c) => ({ id: c.id, pinned: (c as NuvioCollection).pinToTop === true })),
        removed: merged.removed,
      });
      await rpc('sync_push_home_catalog_settings', { p_profile_id: index, p_platform: HOME_PLATFORM, p_settings_json: settings });
      results.push({ index, ok: true, addon, collections: ours.length, rows: rows.length });
      log.info(`profile "${p.slug}" sent to Nuvio profile ${index}`);
    } catch (e) {
      if (e instanceof NuvioError && e.code === 'auth') throw e;
      log.warn(`profile "${p.slug}" not sent to Nuvio profile ${index}`, e);
      results.push({ index, ok: false, error: (e as Error).message });
    }
  }
  setSetting(pushedKey(p.slug), JSON.stringify({ at: Date.now(), results }));
  return results;
}
