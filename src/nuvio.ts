// Nuvio accounts: send a profile to the user's Nuvio profiles through Nuvio's public sync API
// (https://nuvio.tv/docs/server-api): install the addon, write the collections and the home order (rows and
// collections, saved in Nuvio's cloud and used by the TV, phone and desktop apps).
// Only MyShelf's own entries are replaced: other addons, collections made in Nuvio and their rows stay where they are.
// Several accounts can be linked (a household with one Nuvio account each). A Nuvio password is sent to Nuvio once;
// only the session (refresh token) is kept, in the settings table.
import crypto from 'node:crypto';
import { applyCovers, folderCoversQuick } from './addon/covers.ts';
import { addonId, buildCollections, buildManifest } from './addon/manifest.ts';
import { deleteSetting, getSetting, setSetting } from './db.ts';
import { USER_AGENT, readBody } from './http.ts';
import { log } from './log.ts';
import { installUrl, type LoadedProfile } from './profile/store.ts';
import { deleteViewers, viewerFor } from './foryou/viewers.ts';
import type { NuvioApp, NuvioCollection } from './types.ts';

export const NUVIO_SERVER = 'https://api.nuvio.tv';
/** Publishable key that Nuvio publishes for third-party clients (nuvio.tv/docs/server-api): public, not a secret. */
export const NUVIO_KEY = 'sb_publishable_1Clq8rlTVACkdcZuqr6_AD__xUUC_EN';
/** Home order shared by Nuvio's TV, phone and desktop apps. */
const HOME_PLATFORM = 'home_catalog_shared';
// The TV app's settings (the phone's have another format, and none of ours but the row names, kept in HOME_PLATFORM).
const TV_PLATFORM = 'tv';
/** Profiles the current Nuvio apps support. */
const MAX_PROFILES = 6;
const MAX_ACCOUNTS = 20;

const ACCOUNTS = 'nuvio.accounts';
const targetsKey = (slug: string) => `nuvio.targets.${slug}`;
const pushedKey = (slug: string) => `nuvio.pushed.${slug}`;

interface Account {
  id: string;
  email: string;
  /** Self-hosted Nuvio server and its publishable key (empty: Nuvio's own). */
  server?: string;
  key?: string;
  access: string;
  refresh: string;
  expires: number;
  /** The session was refused: log in again. */
  expired?: boolean;
}

export class NuvioError extends Error {
  /** `auth`: the session is gone (log in again); `invalid`: wrong email or password; `api`: Nuvio refused or is down. */
  readonly code: 'auth' | 'invalid' | 'api';
  constructor(code: 'auth' | 'invalid' | 'api', message: string) {
    super(message);
    this.code = code;
  }
}

const parse = <T>(k: string): T | undefined => {
  try {
    return JSON.parse(getSetting(k) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
};

function readAccounts(): Account[] {
  const list = parse<Account[]>(ACCOUNTS);
  if (list) return list;
  // First version: one account in nuvio.session (+ nuvio.server, nuvio.key).
  const old = parse<{ email: string; access: string; refresh: string; expires: number }>('nuvio.session');
  if (!old?.refresh) return [];
  const acc: Account = { id: crypto.randomBytes(6).toString('hex'), ...old, ...(getSetting('nuvio.server') ? { server: getSetting('nuvio.server') } : {}), ...(getSetting('nuvio.key') ? { key: getSetting('nuvio.key') } : {}) };
  writeAccounts([acc]);
  for (const k of ['nuvio.session', 'nuvio.server', 'nuvio.key']) deleteSetting(k);
  return [acc];
}

function writeAccounts(list: Account[]): void {
  setSetting(ACCOUNTS, JSON.stringify(list));
}

function updateAccount(id: string, patch: Partial<Account>): Account | undefined {
  const list = readAccounts();
  const i = list.findIndex((a) => a.id === id);
  if (i < 0) return undefined;
  list[i] = { ...list[i]!, ...patch };
  writeAccounts(list);
  return list[i];
}

const serverOf = (a: { server?: string }) => (a.server || NUVIO_SERVER).replace(/\/+$/, '');

// Nuvio rate-limits its API (HTTP 429 when a push to many profiles goes too fast): calls to one server are spaced
// out, and a 429 is retried after Retry-After (or a growing wait).
const GAP_MS = 150;
const RETRIES = 5;
const nextSlot = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pace(server: string): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot.get(server) ?? 0);
  nextSlot.set(server, at + GAP_MS);
  if (at > now) await sleep(at - now);
}

function retryWait(res: Response, attempt: number): number {
  const header = res.headers.get('retry-after');
  const secs = header === null || header.trim() === '' ? NaN : Number(header);
  const date = Number.isNaN(secs) && header ? Date.parse(header) - Date.now() : NaN;
  const ms = !Number.isNaN(secs) ? secs * 1000 : !Number.isNaN(date) ? date : 1000 * 2 ** attempt;
  return Math.min(Math.max(ms, 0), 30_000);
}

async function call(acc: { server?: string; key?: string }, path: string, init: { method?: string; token?: string; body?: unknown } = {}): Promise<Response> {
  const server = serverOf(acc);
  for (let attempt = 0; ; attempt++) {
    await pace(server);
    let res: Response;
    try {
      res = await fetch(`${server}${path}`, {
        method: init.method ?? 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          apikey: acc.key || NUVIO_KEY,
          ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new NuvioError('api', `Nuvio unreachable: ${(e as Error).message}`);
    }
    if (res.status !== 429 || attempt >= RETRIES) return res;
    const wait = retryWait(res, attempt);
    await res.body?.cancel();
    log.warn(`Nuvio rate limit (429), retrying in ${Math.round(wait / 100) / 10} s`);
    // Later calls to this server wait too.
    nextSlot.set(server, Math.max(nextSlot.get(server) ?? 0, Date.now() + wait));
    await sleep(wait);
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

type TokenResponse = { access_token: string; refresh_token: string; expires_in?: number };
const session = (r: TokenResponse) => ({ access: r.access_token, refresh: r.refresh_token, expires: Date.now() + (r.expires_in ?? 3600) * 1000, expired: false });

export interface AccountInfo { id: string; email: string; server: string; customKey: boolean; expired: boolean; /** Profiles were separated: their old sharing can be restored. */ sharingBackup: boolean }
const info = (a: Account): AccountInfo => ({ id: a.id, email: a.email, server: a.server ?? '', customKey: Boolean(a.key), expired: Boolean(a.expired), sharingBackup: !!getSetting(`nuvio.backup.${a.id}`) });

export const nuvioAccounts = (): AccountInfo[] => readAccounts().map(info);

/**
 * Link an account (log in). The same email on the same server logs in again (a lost session) and keeps its place.
 * Server and key: empty = Nuvio's own (a self-hosted Nuvio server has its own).
 */
export async function nuvioAddAccount(email: string, password: string, server = '', key = ''): Promise<AccountInfo> {
  const target = { server: server.replace(/\/+$/, ''), key };
  const res = await call(target, '/auth/v1/token?grant_type=password', { body: { email, password } });
  if (res.status === 400 || res.status === 401) {
    await res.body?.cancel();
    throw new NuvioError('invalid', 'wrong email or password');
  }
  if (!res.ok) throw new NuvioError('api', await errorText(res));
  const s = session(await json<TokenResponse>(res));
  const list = readAccounts();
  const same = list.find((a) => a.email.toLowerCase() === email.toLowerCase() && serverOf(a) === serverOf(target));
  if (same) {
    log.info('Nuvio account linked again');
    // A key typed again replaces the old one; left empty, the old one stays.
    return info(updateAccount(same.id, { ...s, email, ...(key ? { key } : {}) })!);
  }
  if (list.length >= MAX_ACCOUNTS) throw new NuvioError('api', 'too many accounts');
  const acc: Account = { id: crypto.randomBytes(6).toString('hex'), email, ...(target.server ? { server: target.server } : {}), ...(key ? { key } : {}), ...s };
  writeAccounts([...list, acc]);
  log.info('Nuvio account linked');
  return info(acc);
}

export async function nuvioRemoveAccount(id: string): Promise<boolean> {
  const list = readAccounts();
  const acc = list.find((a) => a.id === id);
  if (!acc) return false;
  writeAccounts(list.filter((a) => a !== acc));
  deleteViewers(id);
  deleteSetting(backupKey(id));
  if (!acc.expired) await call(acc, '/auth/v1/logout', { token: acc.access }).then((r) => r.body?.cancel(), () => undefined);
  log.info('Nuvio account unlinked');
  return true;
}

// One refresh at a time per account: the refresh token changes at every use.
const refreshing = new Map<string, Promise<string>>();

/** A valid access token, refreshed when about to expire. */
async function accessToken(id: string): Promise<string> {
  const acc = readAccounts().find((a) => a.id === id);
  if (!acc) throw new NuvioError('auth', 'Nuvio account not linked');
  if (acc.expired) throw new NuvioError('auth', 'Nuvio session expired');
  if (acc.expires - Date.now() > 60_000) return acc.access;
  const pending = refreshing.get(id);
  if (pending) return pending;
  const p = (async () => {
    const res = await call(acc, '/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: acc.refresh } });
    if (res.status === 400 || res.status === 401) {
      await res.body?.cancel();
      updateAccount(id, { expired: true });
      throw new NuvioError('auth', 'Nuvio session expired');
    }
    if (!res.ok) throw new NuvioError('api', await errorText(res));
    return updateAccount(id, session(await json<TokenResponse>(res)))!.access;
  })().finally(() => refreshing.delete(id));
  refreshing.set(id, p);
  return p;
}

function accountOf(id: string): Account {
  const acc = readAccounts().find((a) => a.id === id);
  if (!acc) throw new NuvioError('auth', 'Nuvio account not linked');
  return acc;
}

async function rpc<T>(id: string, name: string, body: unknown): Promise<T> {
  const res = await call(accountOf(id), `/rest/v1/rpc/${name}`, { token: await accessToken(id), body });
  if (res.status === 401) {
    await res.body?.cancel();
    updateAccount(id, { expired: true });
    throw new NuvioError('auth', 'Nuvio session expired');
  }
  if (!res.ok) throw new NuvioError('api', `${name}: ${await errorText(res)}`);
  return json<T>(res);
}

async function restGet<T>(id: string, path: string): Promise<T> {
  const res = await call(accountOf(id), `/rest/v1/${path}`, { method: 'GET', token: await accessToken(id) });
  if (!res.ok) throw new NuvioError('api', `${path.split('?')[0]}: ${await errorText(res)}`);
  return json<T>(res);
}

// Avatar catalog (public): avatar ID → image and background color. Kept for 6 hours per server.
const avatarCatalogs = new Map<string, { at: number; byId: Map<string, { image: string; color?: string }> }>();
async function avatarCatalog(acc: Account) {
  const server = serverOf(acc);
  const hit = avatarCatalogs.get(server);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.byId;
  const byId = new Map<string, { image: string; color?: string }>();
  try {
    const res = await call(acc, '/rest/v1/rpc/get_avatar_catalog', { body: {} });
    if (res.ok) {
      for (const a of (await json<Array<{ id: string; storage_path?: string; bg_color?: string | null }>>(res)) ?? []) {
        if (a.storage_path) byId.set(a.id, { image: `${server}/storage/v1/object/public/avatars/${a.storage_path.replace(/^\/+/, '')}`, ...(a.bg_color ? { color: a.bg_color } : {}) });
      }
    } else await res.body?.cancel();
  } catch {
    /* avatars are decoration: initials instead */
  }
  avatarCatalogs.set(server, { at: Date.now(), byId });
  return byId;
}

export interface NuvioProfile { index: number; name: string; color?: string; avatar?: string; sharedAddons: boolean }

export async function nuvioProfiles(id: string): Promise<NuvioProfile[]> {
  const rows = await rpc<Array<{ profile_index: number; name: string; avatar_color_hex?: string; avatar_id?: string | null; avatar_url?: string | null; uses_primary_addons?: boolean }>>(id, 'sync_pull_profiles', {});
  const avatars = await avatarCatalog(accountOf(id));
  return (rows ?? [])
    .filter((r) => r.profile_index >= 1 && r.profile_index <= MAX_PROFILES)
    .sort((a, b) => a.profile_index - b.profile_index)
    .map((r) => {
      const av = r.avatar_id ? avatars.get(r.avatar_id) : undefined;
      const avatar = (r.avatar_url && /^https:\/\//.test(r.avatar_url) ? r.avatar_url : undefined) ?? av?.image;
      const color = av?.color ?? r.avatar_color_hex;
      return { index: r.profile_index, name: r.name, ...(color ? { color } : {}), ...(avatar ? { avatar } : {}), sharedAddons: r.profile_index > 1 && Boolean(r.uses_primary_addons) };
    });
}

// ---- Separate addons (profiles that use profile 1's) ----
// A Nuvio profile with "uses_primary_addons" reads profile 1's addons, so profile 1's addon URL and its "For you"
// rows. Separating gives it a copy of profile 1's list (same order, same addons, so streams keep working) and then
// turns the sharing off. Profiles and addon lists are saved first (settings), and can be put back.

/** A profile row as sync_pull_profiles returns it (all fields kept: sync_push_profiles replaces the whole list). */
type RawProfile = Record<string, unknown> & { profile_index: number; uses_primary_addons?: boolean };

const backupKey = (account: string) => `nuvio.backup.${account}`;

export interface SharingBackup { at: number; profiles: RawProfile[]; addons: Record<string, NuvioAddon[]> }

export const nuvioSharingBackup = (account: string) => parse<SharingBackup>(backupKey(account));

const ADDON_COLUMNS = 'select=url,name,enabled,sort_order';
const addonsOf = (account: string, index: number) => restGet<NuvioAddon[]>(account, `addons?${ADDON_COLUMNS}&profile_id=eq.${index}&order=sort_order`);
const asPush = (list: NuvioAddon[]) =>
  [...list].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)).map((a, i) => ({ url: a.url, ...(a.name ? { name: a.name } : {}), enabled: a.enabled !== false, sort_order: i }));
const sameUrls = (a: NuvioAddon[], b: NuvioAddon[]) => JSON.stringify(asPush(a).map((x) => x.url)) === JSON.stringify(asPush(b).map((x) => x.url));

/** The profile list as the apps push it: every profile with its fields, `shared` deciding uses_primary_addons. */
function profilesPayload(rows: RawProfile[], shared: (r: RawProfile) => boolean) {
  return {
    p_client_max_profiles: MAX_PROFILES,
    p_profiles: [...rows].sort((a, b) => a.profile_index - b.profile_index).map((r) => ({
      profile_index: r.profile_index,
      name: r.name,
      avatar_color_hex: r.avatar_color_hex ?? null,
      uses_primary_addons: shared(r),
      uses_primary_plugins: r.uses_primary_plugins === true,
      avatar_id: r.avatar_url ? null : (r.avatar_id ?? null),
      avatar_url: r.avatar_url || null,
      profile_background_id: r.profile_background_id ?? null,
      profile_background_url: r.profile_background_url || null,
    })),
  };
}

export interface UnshareResult { profile: number; ok: boolean; error?: string }

/**
 * Give profiles that use profile 1's addons their own copy of them, then turn the sharing off for those whose copy
 * was verified. A profile whose copy fails keeps sharing (nothing lost: it still reads profile 1's addons).
 */
export async function nuvioUnshare(account: string, indexes: number[]): Promise<UnshareResult[]> {
  const rows = ((await rpc<RawProfile[]>(account, 'sync_pull_profiles', {})) ?? []).filter((r) => r.profile_index >= 1 && r.profile_index <= MAX_PROFILES);
  const targets = indexes.filter((i) => i > 1 && rows.some((r) => r.profile_index === i && r.uses_primary_addons));
  if (!targets.length) return indexes.map((profile) => ({ profile, ok: true }));
  const primary = await addonsOf(account, 1);
  if (!primary?.length) throw new NuvioError('api', 'profile 1 has no addons');
  const addons: Record<string, NuvioAddon[]> = { 1: primary };
  for (const i of targets) addons[i] = (await addonsOf(account, i)) ?? [];
  // The oldest backup is kept until restored: a second run must not save the already separated state over it.
  if (!nuvioSharingBackup(account)) setSetting(backupKey(account), JSON.stringify({ at: Date.now(), profiles: rows, addons } satisfies SharingBackup));

  const copied = new Set<number>();
  const results: UnshareResult[] = [];
  for (const i of targets) {
    try {
      await rpc(account, 'sync_push_addons', { p_profile_id: i, p_addons: asPush(primary) });
      if (!sameUrls((await addonsOf(account, i)) ?? [], primary)) throw new NuvioError('api', 'addon copy not saved');
      copied.add(i);
    } catch (e) {
      results.push({ profile: i, ok: false, error: e instanceof NuvioError && e.code === 'auth' ? 'auth' : (e as Error).message });
    }
  }
  if (copied.size) {
    await rpc(account, 'sync_push_profiles', profilesPayload(rows, (r) => r.uses_primary_addons === true && !copied.has(r.profile_index)));
    const after = (await rpc<RawProfile[]>(account, 'sync_pull_profiles', {})) ?? [];
    for (const i of copied) {
      const off = after.some((r) => r.profile_index === i && !r.uses_primary_addons);
      results.push(off ? { profile: i, ok: true } : { profile: i, ok: false, error: 'sharing not turned off' });
    }
  }
  log.info(`Nuvio: addons separated on ${results.filter((r) => r.ok).length} of ${targets.length} profiles`);
  return [...results, ...indexes.filter((i) => !targets.includes(i)).map((profile) => ({ profile, ok: true }))].sort((a, b) => a.profile - b.profile);
}

/** Put back the profiles and addon lists saved before the first separation, then forget the backup. */
export async function nuvioRestoreSharing(account: string): Promise<boolean> {
  const b = nuvioSharingBackup(account);
  if (!b) return false;
  for (const [i, list] of Object.entries(b.addons)) {
    if (i !== '1') await rpc(account, 'sync_push_addons', { p_profile_id: Number(i), p_addons: asPush(list) });
  }
  await rpc(account, 'sync_push_profiles', profilesPayload(b.profiles, (r) => r.uses_primary_addons === true));
  deleteSetting(backupKey(account));
  log.info('Nuvio: profile sharing restored');
  return true;
}

// ---- Watch history (read only, for the "For you" rows) ----

/** What a Nuvio profile watched, is watching and saved. IDs as the apps store them: tt…, tmdb:…, others. */
export interface WatchHistory {
  watched: Array<{ id: string; type: string; season?: number; episode?: number; at: number }>;
  progress: Array<{ id: string; type: string; position: number; duration: number; at: number }>;
  library: Array<{ id: string; type: string; at: number }>;
}

/** Same page size as Nuvio's apps; a long history stops after HISTORY_PAGES pages (the oldest matter least). */
const HISTORY_PAGE = 900;
const HISTORY_PAGES = 5;

export async function nuvioHistory(id: string, profile: number): Promise<WatchHistory> {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  type Item = { content_id?: string; content_type?: string; season?: number | null; episode?: number | null; watched_at?: number; position?: number; duration?: number; last_watched?: number; added_at?: number };
  const watched: WatchHistory['watched'] = [];
  for (let page = 1; page <= HISTORY_PAGES; page++) {
    const rows = (await rpc<Item[]>(id, 'sync_pull_watched_items', { p_profile_id: profile, p_page: page, p_page_size: HISTORY_PAGE })) ?? [];
    for (const r of rows) {
      if (!r.content_id || !r.content_type) continue;
      watched.push({ id: r.content_id, type: r.content_type, ...(num(r.season) != null ? { season: r.season! } : {}), ...(num(r.episode) != null ? { episode: r.episode! } : {}), at: num(r.watched_at) ?? 0 });
    }
    if (rows.length < HISTORY_PAGE) break;
  }
  const progress = ((await rpc<Item[]>(id, 'sync_pull_watch_progress', { p_profile_id: profile })) ?? [])
    .filter((r) => r.content_id && r.content_type && num(r.duration))
    .map((r) => ({ id: r.content_id!, type: r.content_type!, position: num(r.position) ?? 0, duration: r.duration!, at: num(r.last_watched) ?? 0 }));
  const library = ((await rpc<Item[]>(id, 'sync_pull_library', { p_profile_id: profile })) ?? [])
    .filter((r) => r.content_id && r.content_type)
    .map((r) => ({ id: r.content_id!, type: r.content_type!, at: num(r.added_at) ?? 0 }));
  return { watched, progress, library };
}

// ---- Merging (pure, tested) ----

export interface NuvioAddon { url: string; name?: string | null; enabled?: boolean; sort_order?: number }

const ourAddon = (token: string) => new RegExp(`/${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/v/[^/]+)?/manifest\\.json$`);

/**
 * The profile's addons with MyShelf added at the end if missing (found by its token in the URL), enabled, and with
 * the viewer's URL when `viewer` is given (an install without it, or with another viewer, is replaced in place).
 * Without `viewer` any address of this profile is fine. `undefined`: no change.
 */
export function mergeAddons(existing: NuvioAddon[], manifestUrl: string, token: string, viewer?: string): NuvioAddon[] | undefined {
  const sorted = [...existing].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  const re = ourAddon(token);
  const mine = sorted.find((a) => re.test(a.url));
  const rightUrl = !viewer || !!mine?.url.endsWith(`/${token}/v/${viewer}/manifest.json`);
  if (mine && mine.enabled !== false && rightUrl) return undefined;
  const out = sorted
    // Other copies of MyShelf for this profile (another viewer's URL): one is enough.
    .filter((a) => a === mine || !re.test(a.url))
    .map((a, i) => ({ url: a === mine && !rightUrl ? manifestUrl : a.url, name: a.name ?? null, enabled: a === mine ? true : a.enabled !== false, sort_order: i }));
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

/** MyShelf's home entries in the profile's order: a row, or a collection (pinned ones go to the top in Nuvio). */
export type OurHomeItem = { row: { type: string; id: string } } | { collection: string; pinned: boolean };

/**
 * Home order with MyShelf's entries as in the profile: pinned collections at the top, then rows and the other
 * collections mixed as in the profile, where MyShelf's rows were (right after the pinned ones the first time).
 * Entries of other addons and of collections made in Nuvio keep their order; the settings' other fields are kept.
 */
export function mergeHomeOrder(
  settings: Record<string, unknown> | null | undefined,
  ours: { addonId: string; items: OurHomeItem[]; removed: string[] },
): Record<string, unknown> {
  const items = (Array.isArray(settings?.items) ? (settings.items as HomeItem[]) : []).slice().sort((a, b) => a.order - b.order);
  const colIds = new Set([...ours.items.flatMap((it) => ('collection' in it ? [it.collection] : [])), ...ours.removed]);
  const isOurs = (it: HomeItem) => (it.is_collection ? colIds.has(it.collection_id) : it.addon_id === ours.addonId);
  const firstRow = items.findIndex((it) => !it.is_collection && it.addon_id === ours.addonId);
  const others = items.filter((it) => !isOurs(it));
  const at = firstRow < 0 ? 0 : items.slice(0, firstRow).filter((it) => !isOurs(it)).length;
  const toItem = (it: OurHomeItem) => ('row' in it ? rowItem(ours.addonId, it.row.type, it.row.id) : collectionItem(it.collection));
  const pinned = (it: OurHomeItem) => 'collection' in it && it.pinned;
  const next = [
    ...ours.items.filter(pinned).map(toItem),
    ...others.slice(0, at),
    ...ours.items.filter((it) => !pinned(it)).map(toItem),
    ...others.slice(at),
  ].map((it, i) => ({ ...it, order: i }));
  return { ...(settings ?? {}), items: next };
}

/**
 * Home rows (those Nuvio shows) and collections (those sent) in the profile's order: a collection goes after the
 * number of home rows in its `homePosition`, after the last row without one.
 */
export function homeSequence(
  catalogs: Array<{ type: string; id: string; home?: boolean }>,
  collections: NuvioCollection[],
  rows: Array<{ type: string; id: string }>,
): OurHomeItem[] {
  const served = new Set(rows.map((r) => `${r.type}:${r.id}`));
  const shown = catalogs.filter((c) => c.home !== false);
  const place = (c: NuvioCollection) => Math.min(typeof c.homePosition === 'number' ? c.homePosition : shown.length, shown.length);
  const out: OurHomeItem[] = [];
  for (let i = 0; i <= shown.length; i++) {
    for (const c of collections) if (place(c) === i) out.push({ collection: c.id, pinned: c.pinToTop === true });
    const r = shown[i];
    if (r && served.has(`${r.type}:${r.id}`)) out.push({ row: { type: r.type, id: r.id } });
  }
  return out;
}

// ---- App settings ----

/** The home settings shared by TV and phone with the app settings of the profile (row names: phone only). */
export function withSharedAppSettings(settings: Record<string, unknown>, app: NuvioApp | undefined): Record<string, unknown> {
  return app?.cleanNames === undefined ? settings : { ...settings, show_catalog_type: !app.cleanNames };
}

/**
 * TV app settings to set: preference name → value, as the TV app keeps them (`layout_settings`). Hero rows are the
 * profile's among `rows` (those sent to this Nuvio profile), as the TV's keys "<addon>_<type>_<catalog>".
 */
export function tvAppSettings(app: NuvioApp | undefined, addonId: string, rows: Array<{ type: string; id: string }>): Record<string, boolean | string> {
  const out: Record<string, boolean | string> = {};
  if (!app) return out;
  if (app.cleanNames !== undefined) {
    out.catalog_type_suffix_enabled = !app.cleanNames;
    out.catalog_addon_name_enabled = !app.cleanNames;
  }
  if (app.addonMeta !== undefined) out.prefer_external_meta_addon_detail = app.addonMeta;
  if (app.addonOrder !== undefined) out.follow_addons_order = app.addonOrder;
  const sent = new Set(rows.map((r) => `${r.type}:${r.id}`));
  const hero = (app.hero ?? []).filter((r) => sent.has(r)).map((r) => {
    const i = r.indexOf(':');
    return `${addonId}_${r.slice(0, i)}_${r.slice(i + 1)}`;
  });
  if (hero.length) {
    out.hero_section_enabled = true;
    out.hero_catalog_keys = JSON.stringify(hero);
    out.hero_catalog_key = hero[0];
  }
  return out;
}

/**
 * The TV's settings blob with `changes` in its layout settings ({type, value} entries, as the app writes them).
 * Undefined without the app's layout settings: the TV replaces each group as a whole, so a blob made here would wipe
 * the rest. `changed` false when it already had them.
 */
export function mergeTvSettings(blob: unknown, changes: Record<string, boolean | string>): { settings: Record<string, unknown>; changed: boolean } | undefined {
  const b = blob as { features?: Record<string, unknown> } | null | undefined;
  const layout = b?.features?.layout_settings;
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return undefined;
  const next: Record<string, unknown> = { ...(layout as Record<string, unknown>) };
  let changed = false;
  for (const [k, value] of Object.entries(changes)) {
    const entry = { type: typeof value === 'boolean' ? 'boolean' : 'string', value };
    if (JSON.stringify(next[k]) === JSON.stringify(entry)) continue;
    next[k] = entry;
    changed = true;
  }
  return { settings: { ...(b as Record<string, unknown>), features: { ...b!.features, layout_settings: next } }, changed };
}

// ---- Push ----

export interface Target { account: string; profile: number }

export interface PushResult extends Target {
  ok: boolean;
  /**
   * Addon: added (or its address updated), already there, or not touched (the profile uses profile 1's addons and
   * it's missing there).
   */
  addon?: 'added' | 'present' | 'shared_missing';
  /** The profile has its own addons, so its own "For you" rows (profiles sharing profile 1's addons do not). */
  personal?: boolean;
  /** Separating its addons from profile 1's failed (it was sent as shared). */
  unshareError?: string;
  collections?: number;
  rows?: number;
  /**
   * TV app settings: written, already so, or not found (the TV has never saved its settings for this profile; they
   * are written at the next push after Nuvio is opened on the TV). Absent when the profile sets none.
   */
  tv?: 'set' | 'same' | 'missing';
  /** `auth`: the account's session is gone; otherwise Nuvio's message. */
  error?: string;
}

/** Nuvio profiles chosen for a MyShelf profile (of linked accounts), and the last push. */
export function nuvioTargets(slug: string): { targets: Target[]; pushed?: { at: number; results: PushResult[] } } {
  const accounts = readAccounts();
  const raw = parse<unknown[]>(targetsKey(slug)) ?? [];
  // First version: profile numbers of the only account.
  const targets = raw
    .map((t) => (typeof t === 'number' ? (accounts[0] ? { account: accounts[0].id, profile: t } : undefined) : (t as Target)))
    .filter((t): t is Target => !!t && accounts.some((a) => a.id === t.account));
  const pushed = parse<{ at: number; results: PushResult[] }>(pushedKey(slug));
  return { targets, ...(pushed && Array.isArray(pushed.results) && pushed.results.every((r) => typeof r.account === 'string') ? { pushed } : {}) };
}

export interface PushProgress { done: number; total: number; current?: Target }

// Steps of one push: the profile list of each account, then 8 calls per Nuvio profile (2 for the TV settings, counted
// also when there are none to write).
const STEPS_PER_TARGET = 8;

/** Send a profile to Nuvio profiles of one or more accounts. `base`: public address of this server (addon URL, covers). */
export async function nuvioPush(p: LoadedProfile, targets: Target[], base: string, onProgress?: (p: PushProgress) => void): Promise<PushResult[]> {
  const progress: PushProgress = { done: 0, total: 0, current: undefined };
  const step = (n = 1, current?: Target) => {
    progress.done = Math.min(progress.total, progress.done + n);
    if (current !== undefined) progress.current = current;
    onProgress?.({ ...progress });
  };
  const ourId = addonId(p);
  // No client waiting: the covers of a profile just saved can take a while to draw.
  const ours = applyCovers(buildCollections(p), await folderCoversQuick(p, 120_000), base);
  const homeRows = (personal: boolean) => buildManifest(p, personal ? { names: new Map(), drop: new Set() } : undefined).catalogs
    .filter((c) => c.showInHome !== false && !c.extraRequired?.length)
    .map((c) => ({ type: c.type, id: c.id }));
  const sent = new Set(ours.map((c) => c.id));
  const sentCollections = (p.profile.collections ?? []).filter((c) => sent.has(c.id));
  // Profiles sharing profile 1's addons read profile 1's URL: its "For you" rows are not theirs, and stay out of
  // their home.
  const plan = { personal: homeRows(true), shared: homeRows(false) };
  const sequence = {
    personal: homeSequence(p.profile.catalogs, sentCollections, plan.personal),
    shared: homeSequence(p.profile.catalogs, sentCollections, plan.shared),
  };
  setSetting(targetsKey(p.slug), JSON.stringify(targets));

  const one = async (account: string, index: number, list: NuvioProfile[], c: { n: number }): Promise<PushResult> => {
    const tick = () => { c.n++; step(); };
    const np = list.find((x) => x.index === index);
    if (!np) return { account, profile: index, ok: false, error: 'profile not found' };
    step(0, { account, profile: index });
    // Addons of a profile that shares profile 1's are read from profile 1: not changed from here.
    const addonProfile = np.sharedAddons ? 1 : index;
    const addons = await restGet<NuvioAddon[]>(account, `addons?select=url,name,enabled,sort_order&profile_id=eq.${addonProfile}&order=sort_order`);
    tick();
    const viewer = np.sharedAddons ? undefined : viewerFor(account, index);
    const nextAddons = mergeAddons(addons ?? [], installUrl(p.token, base, viewer), p.token, viewer);
    let addon: PushResult['addon'] = 'present';
    if (nextAddons && np.sharedAddons) addon = 'shared_missing';
    else if (nextAddons) {
      await rpc(account, 'sync_push_addons', { p_profile_id: index, p_addons: nextAddons });
      addon = 'added';
    }
    tick();

    const cur = (await rpc<Array<{ collections_json?: unknown }>>(account, 'sync_pull_collections', { p_profile_id: index }))?.[0];
    tick();
    const existing = Array.isArray(cur?.collections_json) ? (cur.collections_json as NuvioCollection[]) : [];
    const merged = mergeCollections(existing, ours, ourId);
    await rpc(account, 'sync_push_collections', { p_profile_id: index, p_collections_json: merged.collections });
    tick();

    const home = (await rpc<Array<{ settings_json?: Record<string, unknown> }>>(account, 'sync_pull_home_catalog_settings', { p_profile_id: index, p_platform: HOME_PLATFORM }))?.[0];
    tick();
    const kind = np.sharedAddons ? 'shared' : 'personal';
    const settings = withSharedAppSettings(mergeHomeOrder(home?.settings_json, { addonId: ourId, items: sequence[kind], removed: merged.removed }), p.profile.nuvio);
    await rpc(account, 'sync_push_home_catalog_settings', { p_profile_id: index, p_platform: HOME_PLATFORM, p_settings_json: settings });
    tick();

    let tv: PushResult['tv'];
    const changes = tvAppSettings(p.profile.nuvio, ourId, plan[kind]);
    if (Object.keys(changes).length) {
      const blob = (await rpc<Array<{ settings_json?: unknown }>>(account, 'sync_pull_profile_settings_blob', { p_profile_id: index, p_platform: TV_PLATFORM }))?.[0];
      tick();
      const next = mergeTvSettings(blob?.settings_json, changes);
      // Without the TV's settings only the row names are also in the shared home settings (phones): no warning.
      const tvOnly = Object.keys(changes).some((k) => !k.startsWith('catalog_'));
      tv = next ? (next.changed ? 'set' : 'same') : tvOnly ? 'missing' : undefined;
      if (next?.changed) await rpc(account, 'sync_push_profile_settings_blob', { p_profile_id: index, p_platform: TV_PLATFORM, p_settings_json: next.settings });
      tick();
    }
    log.info(`profile "${p.slug}" sent to a Nuvio profile`);
    return { account, profile: index, ok: true, addon, personal: !np.sharedAddons, collections: ours.length, rows: plan[kind].length, ...(tv ? { tv } : {}) };
  };

  // Accounts in parallel, the profiles of one account in turn.
  const byAccount = new Map<string, number[]>();
  for (const t of targets) byAccount.set(t.account, [...(byAccount.get(t.account) ?? []), t.profile]);
  progress.total = byAccount.size + targets.length * STEPS_PER_TARGET;
  onProgress?.({ ...progress });
  const perAccount = await Promise.all(
    [...byAccount].map(async ([account, indexes]) => {
      const fail = (e: unknown) => indexes.map((profile) => ({ account, profile, ok: false, error: e instanceof NuvioError && e.code === 'auth' ? 'auth' : (e as Error).message }));
      let list: NuvioProfile[];
      try {
        list = await nuvioProfiles(account);
      } catch (e) {
        step(1 + indexes.length * STEPS_PER_TARGET);
        return fail(e);
      }
      step();
      const out: PushResult[] = [];
      for (const index of indexes) {
        const c = { n: 0 };
        const r = await one(account, index, list, c).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
        // A failed or skipped profile counts as done.
        step(Math.max(0, STEPS_PER_TARGET - c.n));
        if (!(r instanceof Error)) out.push(r);
        else {
          const e = r;
          log.warn(`profile "${p.slug}" not sent to a Nuvio profile`, e);
          out.push({ account, profile: index, ok: false, error: e instanceof NuvioError && e.code === 'auth' ? 'auth' : (e as Error).message });
        }
      }
      return out;
    }),
  );
  const results = perAccount.flat();
  setSetting(pushedKey(p.slug), JSON.stringify({ at: Date.now(), results }));
  return results;
}
