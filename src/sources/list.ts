// Hand-picked titles: the row's IDs in the given order. No call of its own; enrichment does the rest.
import type { Kind, Ref } from '../types.ts';

export function listItems(items: string[], type: Kind): Ref[] {
  return items.map((id): Ref => (id.startsWith('tmdb:') ? { type, tmdb: Number(id.slice(5)) } : { type, imdb: id }));
}
