// The home as one list: shown rows and collections mixed. The profile keeps the rows in `catalogs` (hidden ones in
// their slots) and gives each collection the number of home rows above it (`homePosition`; none: after the last
// row). Pinned collections always come first, as Nuvio shows them.
import type { CatalogDef, Collection } from './api';
import type { HomeDraft } from './draft';
import { keyOf } from './components/RowEditor';

export type HomeItem = { kind: 'row'; key: string } | { kind: 'collection'; id: string };

/** Sortable ID: rows use their key (`movie:…`, `series:…`), collections a prefix of their own. */
export const itemId = (it: HomeItem) => (it.kind === 'row' ? it.key : `collection:${it.id}`);

const shownRows = (catalogs: CatalogDef[]) => catalogs.filter((c) => c.home !== false);

/** Place of a collection among the shown rows: -1 pinned (before everything), else rows above it. */
function place(c: Collection, rows: number): number {
  if (c.pinToTop) return -1;
  return typeof c.homePosition === 'number' ? Math.min(c.homePosition, rows) : rows;
}

export function compose({ catalogs, collections }: HomeDraft): HomeItem[] {
  const rows = shownRows(catalogs);
  const out: HomeItem[] = [];
  for (let i = -1; i <= rows.length; i++) {
    for (const c of collections) if (place(c, rows.length) === i) out.push({ kind: 'collection', id: c.id });
    const r = i >= 0 ? rows[i] : undefined;
    if (r) out.push({ kind: 'row', key: keyOf(r) });
  }
  return out;
}

/**
 * Back from the list to the profile: shown rows take the list's order (hidden ones keep their slots), collections
 * the list's order and the number of rows above them. `catalogs` must already have the rows the list shows.
 */
export function decompose(items: HomeItem[], catalogs: CatalogDef[], collections: Collection[]): HomeDraft {
  const byKey = new Map(catalogs.map((c) => [keyOf(c), c]));
  const order = items.flatMap((it) => (it.kind === 'row' && byKey.has(it.key) ? [byKey.get(it.key)!] : []));
  let next = 0;
  const nextCatalogs = catalogs.map((c) => (c.home !== false ? (order[next++] ?? c) : c));

  const byId = new Map(collections.map((c) => [c.id, c]));
  const total = order.length;
  let above = 0;
  const placed: Collection[] = [];
  for (const it of items) {
    if (it.kind === 'row') {
      if (byKey.has(it.key)) above++;
      continue;
    }
    const c = byId.get(it.id);
    if (!c) continue;
    // Pinned: shown first whatever the number; it keeps the place it goes back to once unpinned.
    if (c.pinToTop) {
      placed.push(c);
      continue;
    }
    const { homePosition: _old, ...rest } = c;
    // After the last row: no number, so rows added later go above it.
    placed.push(above < total ? { ...rest, homePosition: above } : rest);
  }
  // Collections not in the list (none expected) keep their place at the end.
  const missing = collections.filter((c) => !placed.some((p) => p.id === c.id));
  return { catalogs: nextCatalogs, collections: [...placed, ...missing] };
}

/** The list with a row added after the last row (before collections that stay at the end). */
export function withRowAtEnd(items: HomeItem[], key: string): HomeItem[] {
  const last = items.findLastIndex((it) => it.kind === 'row');
  return [...items.slice(0, last + 1), { kind: 'row', key }, ...items.slice(last + 1)];
}
