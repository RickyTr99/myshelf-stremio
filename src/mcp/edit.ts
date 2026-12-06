// Direct edits of a saved profile by the AI (MCP). Each edit reads the stored profile, changes a copy, validates it
// and saves it (author `ai`: the version history groups the AI's saves close together), all synchronously, so two
// calls can't overwrite each other. `apply_changes` runs several operations on one copy and saves once: all or none.
//
// The home is one list of shown rows and collections (as in the editor, web/src/homeOrder.ts): `catalogs` keeps the
// rows (hidden ones in their slots) and each collection the number of shown rows above it. Operations that place
// something work on that list, then the profile is rebuilt from it.
import crypto from 'node:crypto';
import { z } from 'zod';
import { ActionError } from '../actions/errors.ts';
import { editorRows, requireProfile, saveProfileAction } from '../actions/profiles.ts';
import { resolveBuiltin } from '../catalogs/registry.ts';
import { catalogKey, typeFromId } from '../profile/resolve.ts';
import { getVersion } from '../profile/versions.ts';
import type { CatalogDef, Kind, NuvioCollection, NuvioFolder, Profile, SourceDef } from '../types.ts';

type Item = { row: string } | { col: string };

const invalid = (msg: string) => new ActionError('invalid', msg);
const keyOf = (c: { type: string; id: string }) => catalogKey(c.type, c.id);
const shown = (p: Profile) => p.catalogs.filter((c) => c.home !== false);

/** Place of a collection among the shown rows: -1 pinned (first), else rows above it. */
function place(c: NuvioCollection, rows: number): number {
  if (c.pinToTop) return -1;
  return typeof c.homePosition === 'number' ? Math.min(c.homePosition, rows) : rows;
}

function compose(p: Profile): Item[] {
  const rows = shown(p);
  const cols = p.collections ?? [];
  const out: Item[] = [];
  for (let i = -1; i <= rows.length; i++) {
    for (const c of cols) if (place(c, rows.length) === i) out.push({ col: c.id });
    const r = i >= 0 ? rows[i] : undefined;
    if (r) out.push({ row: keyOf(r) });
  }
  return out;
}

/**
 * Back from the list to the profile, after an operation: items of removed rows and collections go, rows shown now
 * but not in the list come after the shown row before them, new collections at the end.
 */
function settle(p: Profile, items: Item[]): void {
  const rows = shown(p);
  const keys = new Set(rows.map(keyOf));
  const cols = p.collections ?? [];
  const list = items.filter((it) => ('row' in it ? keys.has(it.row) : cols.some((c) => c.id === it.col)));
  rows.forEach((r, i) => {
    const k = keyOf(r);
    if (list.some((it) => 'row' in it && it.row === k)) return;
    const prev = i > 0 ? keyOf(rows[i - 1]!) : undefined;
    const at = prev ? list.findIndex((it) => 'row' in it && it.row === prev) + 1 : Math.max(0, list.findIndex((it) => 'row' in it));
    list.splice(at, 0, { row: k });
  });
  for (const c of cols) if (!list.some((it) => 'col' in it && it.col === c.id)) list.push({ col: c.id });

  const byKey = new Map(rows.map((r) => [keyOf(r), r]));
  const order = list.flatMap((it) => ('row' in it ? [byKey.get(it.row)!] : []));
  let next = 0;
  p.catalogs = p.catalogs.map((c) => (c.home !== false ? order[next++]! : c));

  if (!p.collections) return;
  const byId = new Map(cols.map((c) => [c.id, c]));
  let above = 0;
  const placed: NuvioCollection[] = [];
  for (const it of list) {
    if ('row' in it) {
      above++;
      continue;
    }
    const c = byId.get(it.col)!;
    if (c.pinToTop) {
      placed.push(c);
      continue;
    }
    const { homePosition: _old, ...rest } = c;
    // After the last row: no number, so rows added later go above it.
    placed.push(above < order.length ? { ...rest, homePosition: above } : rest);
  }
  p.collections = placed;
}

/** Index in the home list after which to place something: "top", a shown row or a collection. */
function afterIndex(p: Profile, items: Item[], after: string): number {
  if (after === 'top') return 0;
  if (/^(movie|series):/.test(after)) {
    const i = items.findIndex((it) => 'row' in it && it.row === after);
    if (i >= 0) return i + 1;
    if (p.catalogs.some((c) => keyOf(c) === after)) throw invalid(`after: ${after} is hidden (home:false), not in the home`);
    throw invalid(`after: no row ${after}`);
  }
  const id = findCollection(p, after).id;
  return items.findIndex((it) => 'col' in it && it.col === id) + 1;
}

function parseRow(row: string): { type: Kind; id: string; key: string } {
  const m = /^(movie|series):(.+)$/.exec(row);
  if (!m) throw invalid(`row "${row}": "<movie|series>:<id>"`);
  return { type: m[1] as Kind, id: m[2]!, key: row };
}

function findRow(p: Profile, row: string): CatalogDef {
  const r = parseRow(row);
  const def = p.catalogs.find((c) => c.type === r.type && c.id === r.id);
  if (!def) throw new ActionError('not_found', `no row ${row} (see get_profile)`);
  return def;
}

/** A collection by ID, or by title when exactly one has it. */
function findCollection(p: Profile, ref: string): NuvioCollection {
  const cols = p.collections ?? [];
  const hit = cols.find((c) => c.id === ref) ?? (cols.filter((c) => c.title === ref).length === 1 ? cols.find((c) => c.title === ref) : undefined);
  if (!hit) throw new ActionError('not_found', `no collection ${ref} (see get_profile)`);
  return hit;
}

function findFolder(c: NuvioCollection, ref: string): NuvioFolder {
  const hit = c.folders.find((f) => f.id === ref) ?? (c.folders.filter((f) => f.title === ref).length === 1 ? c.folders.find((f) => f.title === ref) : undefined);
  if (!hit) throw new ActionError('not_found', `no folder ${ref} in collection "${c.title}"`);
  return hit;
}

// With the type: a movie row and a series row often share a name ("Action").
const rowLabel = (def: CatalogDef, language: string) => `${def.name || resolveBuiltin(def.id, language)?.name || def.id} (${def.type})`;

/** A row ID made from its name, unique among the profile's rows of that type (as the editor makes them). */
function newRowId(p: Profile, name: string, kind: string, type: Kind): string {
  const base = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || kind;
  const suffix = type === 'movie' ? 'movies' : 'series';
  const taken = new Set(p.catalogs.map(keyOf));
  let id = `${base}_${suffix}`;
  for (let n = 2; taken.has(`${type}:${id}`); n++) id = `${base}_${n}_${suffix}`;
  return id;
}

/** A row source as given by the model, checked for what validation can't see (the type of a TMDB path). */
function checkSource(source: Record<string, unknown>, type: Kind): SourceDef {
  if (source.kind === 'builtin') throw invalid('source: a predefined catalog is added with add_row source {"kind":"builtin","id":"<catalog ID>"}, not changed into');
  if (source.kind === 'search') throw invalid('source: search rows are set with update_settings');
  if (source.kind === 'tmdb' && typeof source.path === 'string') {
    if (type === 'movie' && /^\/(discover\/|trending\/)?tv\b/.test(source.path)) throw invalid(`source.path: ${source.path} lists series, the row is movie`);
    if (type === 'series' && /^\/(discover\/|trending\/)?movie\b/.test(source.path)) throw invalid(`source.path: ${source.path} lists films, the row is series`);
  }
  return source as unknown as SourceDef;
}

/** A row usable in a folder: one of the profile's rows (not search) or a predefined catalog. */
function folderSource(p: Profile, row: string) {
  const r = parseRow(row);
  const def = p.catalogs.find((c) => c.type === r.type && c.id === r.id);
  if (def?.source.kind === 'search') throw invalid(`rows: ${row} is a search row`);
  if (!def && resolveBuiltin(r.id, p.language)?.type !== r.type) throw invalid(`rows: no row or predefined catalog ${row} (see get_profile, list_builtins)`);
  return { addonId: '', type: r.type, catalogId: r.id, genre: null };
}

const uuid = () => crypto.randomUUID();

// Argument schemas (without `profile`), shared by the single tools and apply_changes.
const typeArg = z.enum(['movie', 'series']);
const rowArg = z.string().describe('"<movie|series>:<id>"');
const afterArg = z.string().describe('"top", a home row "<type>:<id>" or a collection ID: placed right after it');
const rowOptions = {
  home: z.boolean().optional().describe('Shown in the home (default true); hidden rows can still be used in folders'),
  shuffle: z.enum(['daily', 'weekly']).nullable().optional().describe('Reshuffle the order every day or week (null: off)'),
  dedupe: z.boolean().optional().describe('Leave out titles already shown in the home rows above'),
  refreshHours: z.union([z.literal(6), z.literal(12), z.literal(24), z.literal(72), z.literal(168)]).optional().describe('"For you" rows: hours the row keeps the same titles (default 24)'),
  hideUnreleased: z.boolean().optional(),
  posterShape: z.enum(['poster', 'landscape', 'square']).optional(),
};
const tileShape = z.enum(['POSTER', 'LANDSCAPE', 'SQUARE']);
const viewMode = z.enum(['FOLLOW_LAYOUT', 'ROWS', 'TABBED_GRID']).describe('How Nuvio opens the collection: FOLLOW_LAYOUT (as the home), ROWS, TABBED_GRID');
const collectionOptions = {
  pinToTop: z.boolean().optional().describe('Always first in the home'),
  viewMode: viewMode.optional(),
  showAllTab: z.boolean().optional().describe('"All" tab (default true)'),
  focusGlow: z.boolean().optional().describe('Glow on the focused tile (default true)'),
};
const folderOptions = {
  tileShape: tileShape.optional().describe('Tile of the folder (default LANDSCAPE)'),
  cover: z.string().url().nullable().optional().describe('Image URL for the tile (null: MyShelf draws one from the rows)'),
  hideTitle: z.boolean().optional().describe('With a cover: title not written under the tile'),
};
const collectionArg = z.string().describe('Collection ID (see get_profile)');
const folderArg = z.string().describe('Folder ID (see get_profile)');

interface Done {
  note: string;
  /** Rows to report problems of (missing key, empty source). */
  rows?: string[];
  /** IDs given to new things. */
  created?: Record<string, string>;
}

interface Op<S extends z.ZodRawShape> {
  title: string;
  description: string;
  args: S;
  destructive?: boolean;
  run: (p: Profile, items: Item[], a: z.infer<z.ZodObject<S>>) => Done;
}

const op = <S extends z.ZodRawShape>(o: Op<S>) => o;

export const OPS = {
  add_row: op({
    title: 'Add row',
    description: 'Add a row to the profile (shown in the home after the last row, or after "after"). The row ID is made from the name; a predefined catalog keeps its own ID. Check the source with preview_row first.',
    args: {
      type: typeArg,
      name: z.string().max(80).optional().describe('Row title (required except for predefined catalogs, which have their own)'),
      source: z.record(z.string(), z.unknown()).describe('Row source (see preview_row)'),
      after: afterArg.optional(),
      ...rowOptions,
    },
    run: (p, items, a) => {
      const name = a.name?.trim() ?? '';
      let def: CatalogDef;
      if (a.source.kind === 'builtin') {
        const id = String(a.source.id ?? '');
        const b = resolveBuiltin(id, p.language);
        if (!b || b.type !== a.type) throw invalid(`source.id: no predefined ${a.type} catalog "${id}" (see list_builtins)`);
        def = { id, type: a.type, name, source: { kind: 'builtin' } };
      } else {
        if (!name) throw invalid('name: required');
        const source = checkSource(a.source, a.type);
        def = { id: newRowId(p, name, String(a.source.kind ?? 'row'), a.type), type: a.type, name, source };
      }
      const key = keyOf(def);
      if (p.catalogs.some((c) => keyOf(c) === key)) throw new ActionError('conflict', `row ${key} already in the profile`);
      setRowFields(def, a);
      p.catalogs.push(def);
      if (def.home !== false) {
        const at = a.after ? afterIndex(p, items, a.after) : items.findLastIndex((it) => 'row' in it) + 1;
        items.splice(at, 0, { row: key });
      }
      return { note: `added row ${rowLabel(def, p.language)}`, rows: [key], created: { row: key } };
    },
  }),

  update_row: op({
    title: 'Update row',
    description: 'Change a row: name, source, home visibility, shuffle, refreshHours, dedupe, hideUnreleased, posterShape. Type and ID stay. A predefined row given a source becomes a custom one.',
    args: {
      row: rowArg,
      name: z.string().max(80).optional(),
      source: z.record(z.string(), z.unknown()).optional().describe('New source (see preview_row)'),
      ...rowOptions,
    },
    run: (p, _items, a) => {
      const def = findRow(p, a.row);
      if (a.name !== undefined) {
        if (!a.name.trim() && def.source.kind !== 'builtin') throw invalid('name: required');
        def.name = a.name.trim();
      }
      if (a.source) def.source = checkSource(a.source, def.type);
      setRowFields(def, a);
      return { note: `changed row ${rowLabel(def, p.language)}`, rows: [a.row] };
    },
  }),

  remove_row: op({
    title: 'Remove row',
    description: 'Remove a row from the profile. It is also taken out of the folders and merged rows that use it (the answer says which).',
    args: { row: rowArg },
    destructive: true,
    run: (p, _items, a) => {
      const def = findRow(p, a.row);
      const label = rowLabel(def, p.language);
      p.catalogs = p.catalogs.filter((c) => c !== def);
      const also: string[] = [];
      for (const c of p.catalogs) {
        if (c.source.kind !== 'merged') continue;
        const members = c.source.members.filter((m) => catalogKey(typeFromId(m) ?? c.type, m) !== a.row);
        if (members.length === c.source.members.length) continue;
        if (!members.length) throw invalid(`${a.row} is the only member of merged row ${keyOf(c)}: remove that row too, or give it other members`);
        c.source = { ...c.source, members };
        also.push(`merged row ${rowLabel(c, p.language)}`);
      }
      for (const col of p.collections ?? []) {
        for (const f of col.folders) {
          const left = f.catalogSources.filter((s) => catalogKey(s.type, s.catalogId) !== a.row);
          if (left.length === f.catalogSources.length) continue;
          f.catalogSources = left;
          also.push(`folder ${col.title} › ${f.title}${left.length ? '' : ' (now empty)'}`);
        }
      }
      return { note: `removed row ${label}${also.length ? `, also from ${also.join(', ')}` : ''}` };
    },
  }),

  move_row: op({
    title: 'Move row',
    description: 'Move a home row right after another row or collection, or to the top.',
    args: { row: rowArg, after: afterArg },
    run: (p, items, a) => {
      const def = findRow(p, a.row);
      if (def.home === false) throw invalid(`${a.row} is hidden (home:false): show it with update_row first`);
      if (a.after === a.row) return { note: `row ${rowLabel(def, p.language)} left in place` };
      const from = items.findIndex((it) => 'row' in it && it.row === a.row);
      const [it] = items.splice(from, 1);
      items.splice(afterIndex(p, items, a.after), 0, it!);
      return { note: `moved row ${rowLabel(def, p.language)}` };
    },
  }),

  add_collection: op({
    title: 'Add collection',
    description: 'Add a Nuvio collection (a home row of folders, each folder showing one or more rows). Placed at the end of the home, or after "after". Add folders with add_folder, or here.',
    args: {
      title: z.string().min(1).max(60),
      after: afterArg.optional(),
      folders: z.array(z.object({ title: z.string().min(1).max(60), rows: z.array(rowArg).min(1), ...folderOptions })).optional(),
      ...collectionOptions,
    },
    run: (p, items, a) => {
      const col: NuvioCollection = {
        backdropImageUrl: null,
        id: uuid(),
        title: a.title.trim(),
        pinToTop: a.pinToTop ?? false,
        focusGlowEnabled: a.focusGlow ?? true,
        viewMode: a.viewMode ?? 'FOLLOW_LAYOUT',
        showAllTab: a.showAllTab ?? true,
        folders: (a.folders ?? []).map((f) => newFolder(p, f)),
      };
      p.collections = [...(p.collections ?? []), col];
      if (a.after) items.splice(afterIndex(p, items, a.after), 0, { col: col.id });
      return { note: `added collection ${col.title}`, created: { collection: col.id, ...Object.fromEntries(col.folders.map((f, i) => [`folder${i + 1}`, f.id])) } };
    },
  }),

  update_collection: op({
    title: 'Update collection',
    description: 'Change a collection: title, place in the home ("after"), pinToTop, viewMode, showAllTab, focusGlow.',
    args: { collection: collectionArg, title: z.string().min(1).max(60).optional(), after: afterArg.optional(), ...collectionOptions },
    run: (p, items, a) => {
      const col = findCollection(p, a.collection);
      if (a.title) col.title = a.title.trim();
      if (a.pinToTop !== undefined) col.pinToTop = a.pinToTop;
      if (a.viewMode) col.viewMode = a.viewMode;
      if (a.showAllTab !== undefined) col.showAllTab = a.showAllTab;
      if (a.focusGlow !== undefined) col.focusGlowEnabled = a.focusGlow;
      if (a.after && a.after !== col.id) {
        items.splice(items.findIndex((it) => 'col' in it && it.col === col.id), 1);
        items.splice(afterIndex(p, items, a.after), 0, { col: col.id });
      }
      return { note: `changed collection ${col.title}` };
    },
  }),

  remove_collection: op({
    title: 'Remove collection',
    description: 'Remove a collection with its folders (the rows stay in the profile).',
    args: { collection: collectionArg },
    destructive: true,
    run: (p, _items, a) => {
      const col = findCollection(p, a.collection);
      p.collections = (p.collections ?? []).filter((c) => c !== col);
      return { note: `removed collection ${col.title}` };
    },
  }),

  add_folder: op({
    title: 'Add folder',
    description: 'Add a folder to a collection: a tile that opens one or more rows (profile rows, also hidden ones, or predefined catalogs from list_builtins). At the end, or after "after".',
    args: {
      collection: collectionArg,
      title: z.string().min(1).max(60),
      rows: z.array(rowArg).min(1),
      after: z.string().optional().describe('"top" or a folder ID: placed right after it'),
      ...folderOptions,
    },
    run: (p, _items, a) => {
      const col = findCollection(p, a.collection);
      const f = newFolder(p, a);
      col.folders.splice(a.after ? folderAfter(col, a.after) : col.folders.length, 0, f);
      return { note: `added folder ${col.title} › ${f.title}`, created: { folder: f.id } };
    },
  }),

  update_folder: op({
    title: 'Update folder',
    description: 'Change a folder: title, rows (the whole list), tileShape, cover, hideTitle.',
    args: { collection: collectionArg, folder: folderArg, title: z.string().min(1).max(60).optional(), rows: z.array(rowArg).min(1).optional(), ...folderOptions },
    run: (p, _items, a) => {
      const col = findCollection(p, a.collection);
      const f = findFolder(col, a.folder);
      if (a.title) f.title = a.title.trim();
      if (a.rows) f.catalogSources = a.rows.map((r) => folderSource(p, r));
      if (a.tileShape) f.tileShape = a.tileShape;
      if (a.cover !== undefined) Object.assign(f, a.cover ? { coverImageUrl: a.cover, customCoverImageUrl: null } : { coverImageUrl: null, customCoverImageUrl: null, hideTitle: false });
      if (a.hideTitle !== undefined) f.hideTitle = a.hideTitle && Boolean(f.coverImageUrl || f.customCoverImageUrl);
      return { note: `changed folder ${col.title} › ${f.title}` };
    },
  }),

  remove_folder: op({
    title: 'Remove folder',
    description: 'Remove a folder from a collection (its rows stay in the profile).',
    args: { collection: collectionArg, folder: folderArg },
    destructive: true,
    run: (p, _items, a) => {
      const col = findCollection(p, a.collection);
      const f = findFolder(col, a.folder);
      col.folders = col.folders.filter((x) => x !== f);
      return { note: `removed folder ${col.title} › ${f.title}` };
    },
  }),

  move_folder: op({
    title: 'Move folder',
    description: 'Move a folder within its collection, right after another folder or to the top.',
    args: { collection: collectionArg, folder: folderArg, after: z.string().describe('"top" or a folder ID') },
    run: (p, _items, a) => {
      const col = findCollection(p, a.collection);
      const f = findFolder(col, a.folder);
      if (a.after === f.id) return { note: `folder ${col.title} › ${f.title} left in place` };
      col.folders = col.folders.filter((x) => x !== f);
      col.folders.splice(folderAfter(col, a.after), 0, f);
      return { note: `moved folder ${col.title} › ${f.title}` };
    },
  }),

  update_settings: op({
    title: 'Update settings',
    description: 'Profile settings: name, language (TMDB, e.g. it-IT), region (country, e.g. IT), search rows, details pages (meta), episodes source, Nuvio app settings.',
    args: {
      name: z.string().min(1).max(60).optional(),
      language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/).optional().describe('e.g. en-US, it-IT'),
      region: z.string().regex(/^[A-Z]{2}$/).optional().describe('e.g. US, IT'),
      search: z.object({ enabled: z.boolean().optional(), anime: z.boolean().optional().describe('Anime in search rows of their own') }).optional(),
      meta: z.boolean().optional().describe('Details pages served by MyShelf (false: left to other addons)'),
      episodes: z.enum(['tmdb', 'tvdb']).optional().describe('Where series episodes come from (tvdb needs its key)'),
      nuvio: z.object({
        cleanNames: z.boolean().nullable().optional().describe('Row names without type and addon name (TV and phone)'),
        addonMeta: z.boolean().nullable().optional().describe('TV: details from the addons (MyShelf) rather than Nuvio\'s own'),
        addonOrder: z.boolean().nullable().optional().describe('TV: rows in the addons\' order'),
        hero: z.array(z.string()).nullable().optional().describe('TV: rows ("<type>:<id>") in the hero at the top of the home'),
      }).optional().describe('Nuvio app settings written by send_to_nuvio; null leaves the app\'s own'),
    },
    run: (p, _items, a) => {
      const changed: string[] = [];
      if (a.name) (p.name = a.name.trim()), changed.push('name');
      if (a.language) (p.language = a.language), changed.push('language');
      if (a.region) (p.region = a.region), changed.push('region');
      if (a.search) (p.search = { ...(p.search ?? { enabled: true, anime: true }), ...a.search }), changed.push('search');
      if (a.meta !== undefined) {
        if (a.meta) delete p.meta;
        else p.meta = false;
        changed.push('details pages');
      }
      if (a.episodes) {
        if (a.episodes === 'tvdb') p.episodes = 'tvdb';
        else delete p.episodes;
        changed.push('episodes');
      }
      if (a.nuvio) {
        const n: Record<string, unknown> = { ...(p.nuvio ?? {}) };
        for (const [k, v] of Object.entries(a.nuvio)) {
          if (v === undefined) continue;
          if (v === null || (Array.isArray(v) && !v.length)) delete n[k];
          else n[k] = v;
        }
        if (Object.keys(n).length) p.nuvio = n as typeof p.nuvio;
        else delete p.nuvio;
        changed.push('Nuvio app');
      }
      return { note: `changed settings: ${changed.join(', ') || 'none'}` };
    },
  }),
};

export type OpName = keyof typeof OPS;

/** Row options as stored: defaults left out. */
function setRowFields(def: CatalogDef, a: { home?: boolean; shuffle?: 'daily' | 'weekly' | null; refreshHours?: number; dedupe?: boolean; hideUnreleased?: boolean; posterShape?: CatalogDef['posterShape'] }): void {
  if (a.refreshHours !== undefined) {
    if (a.refreshHours === 24) delete def.refreshHours;
    else def.refreshHours = a.refreshHours;
  }
  if (a.home !== undefined) {
    if (a.home) delete def.home;
    else def.home = false;
  }
  if (a.shuffle !== undefined) {
    if (a.shuffle) def.shuffle = a.shuffle;
    else delete def.shuffle;
  }
  for (const k of ['dedupe', 'hideUnreleased'] as const) {
    if (a[k] === undefined) continue;
    if (a[k]) def[k] = true;
    else delete def[k];
  }
  if (a.posterShape) {
    if (a.posterShape === 'poster') delete def.posterShape;
    else def.posterShape = a.posterShape;
  }
}

function newFolder(p: Profile, a: { title: string; rows: string[]; tileShape?: 'POSTER' | 'LANDSCAPE' | 'SQUARE'; cover?: string | null; hideTitle?: boolean }): NuvioFolder {
  return {
    coverEmoji: null,
    focusGifUrl: null,
    focusGifEnabled: false,
    heroBackdropUrl: null,
    titleLogoUrl: null,
    id: uuid(),
    title: a.title.trim(),
    tileShape: a.tileShape ?? 'LANDSCAPE',
    ...(a.cover ? { coverImageUrl: a.cover, customCoverImageUrl: null, hideTitle: a.hideTitle ?? false } : { coverImageUrl: null, customCoverImageUrl: null, hideTitle: false }),
    catalogSources: a.rows.map((r) => folderSource(p, r)),
  };
}

function folderAfter(col: NuvioCollection, after: string): number {
  if (after === 'top') return 0;
  return col.folders.indexOf(findFolder(col, after)) + 1;
}

export interface Change {
  op: OpName;
  args: Record<string, unknown>;
}

export interface EditResult {
  profile: string;
  changed: boolean;
  changes: string[];
  /** restore_version with this ID undoes this edit, with the AI edits grouped with it (`undoes`). */
  version?: number;
  undoes?: number;
  created?: Record<string, string>[];
  problems?: { row: string; reason: string }[];
  updatedAt: string;
}

/**
 * Apply operations to a copy of the saved profile and save it once. Synchronous from read to save. Arguments must
 * already be parsed by the operation's schema (the tools do it; apply_changes parses each change).
 */
export function editProfile(slug: string, changes: Change[]): EditResult {
  const sp = requireProfile(slug);
  const p = structuredClone(sp.profile);
  const notes: string[] = [];
  const touched = new Set<string>();
  const created: Record<string, string>[] = [];
  changes.forEach((c, i) => {
    const o = OPS[c.op] as Op<z.ZodRawShape>;
    const items = compose(p);
    try {
      const done = o.run(p, items, c.args);
      settle(p, items);
      notes.push(done.note);
      for (const r of done.rows ?? []) touched.add(r);
      if (done.created) created.push(done.created);
    } catch (e) {
      if (e instanceof ActionError && changes.length > 1) throw new ActionError(e.code, `changes[${i}] (${c.op}): ${e.message}`);
      throw e;
    }
  });
  const saved = saveProfileAction(sp.slug, p, { author: 'ai', note: notes.join('; ') });
  const problems = (editorRows(sp.slug) ?? [])
    .filter((r) => !r.available && touched.has(catalogKey(r.type, r.id)))
    .map((r) => ({ row: catalogKey(r.type, r.id), reason: r.reason ?? 'unavailable' }));
  const v = saved.version != null ? getVersion(sp.slug, saved.version) : undefined;
  return {
    profile: sp.slug,
    changed: saved.version != null,
    changes: notes,
    ...(v ? { version: v.id, undoes: Math.max(1, v.changes) } : {}),
    ...(created.length ? { created } : {}),
    ...(problems.length ? { problems } : {}),
    updatedAt: new Date(saved.updatedAt).toISOString(),
  };
}

/** Parse one change of apply_changes with its operation's schema. */
export function parseChange(raw: unknown, i: number): Change {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const { op: name, ...args } = r;
  if (typeof name !== 'string' || !(name in OPS)) throw invalid(`changes[${i}].op: one of ${Object.keys(OPS).join(', ')}`);
  const parsed = z.object((OPS[name as OpName] as Op<z.ZodRawShape>).args).strict().safeParse(args);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw invalid(`changes[${i}] (${name}).${issue.path.join('.') || 'args'}: ${issue.message}`);
  }
  return { op: name as OpName, args: parsed.data };
}
