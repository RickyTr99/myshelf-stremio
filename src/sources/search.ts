// Text search (the search catalogs). TMDB's own order is loose ("The Gentleman" put the 2025 film after the
// filmography of a namesake), so candidates are ranked here: how well a title matches the query (localized,
// original and English title), how known it is, and the year when the query ends with one. The works of a person
// are added only when the query is that person's name. IMDb IDs and TMDB/IMDb links find that title. A query with a
// typo that finds nothing close is retried without it (TMDB has no fuzzy search) and matched a letter or two apart.
import type { Ctx, Kind, Ref } from '../types.ts';
import { tmdbGet, tmdbType } from './tmdb.ts';

export interface Hit {
  id: number;
  poster_path?: string | null;
  title?: string;
  name?: string;
  original_title?: string;
  original_name?: string;
  release_date?: string;
  first_air_date?: string;
  genre_ids?: number[];
  original_language?: string;
  vote_count?: number;
  popularity?: number;
}
interface Page { results?: Hit[]; total_pages?: number }
interface PersonHit { id: number; name: string; known_for?: Array<{ vote_count?: number; original_language?: string }> }
interface Credit extends Hit { character?: string; job?: string; episode_count?: number }
interface Credits { cast?: Credit[]; crew?: Credit[] }

/** Which titles a search catalog keeps: all, only anime, or all but anime (when anime have their own row). */
export type SearchScope = 'all' | 'anime' | 'no_anime';

const TTL = 3600;
const MAX_PEOPLE = 3;
const MAX_PER_PERSON = 60;
// Talk shows, news and reality: appearances as themselves, not works of the person.
const NOT_WORKS = new Set([10763, 10764, 10767]);
const MIN_EPISODES = 3;
// Votes of a title well known enough that a query matching it has no typo.
const KNOWN = 100;
const AS_SELF = /\b(self|himself|herself|themselves|s[eé] stess[oaie])\b/i;
// Leading articles, ignored when comparing a title with the query ("Gentleman" = "The Gentleman").
const ARTICLES = new Set(['the', 'a', 'an', 'il', 'lo', 'la', 'i', 'gli', 'le', 'l', 'un', 'uno', 'una', 'el', 'los', 'las',
  'les', 'der', 'die', 'das', 'de', 'het']);

export function isAnime(r: { genre_ids?: number[]; original_language?: string }): boolean {
  return !!r.genre_ids?.includes(16) && r.original_language === 'ja';
}

/** Lower case, no accents or punctuation, single spaces. */
export function normalize(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/&/g, ' and ')
    .replace(/['’`]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function stripArticle(s: string): string {
  const i = s.indexOf(' ');
  return i > 0 && ARTICLES.has(s.slice(0, i)) ? s.slice(i + 1) : s;
}

/** How well a title matches the query: 4 same title, 3 starts with it, 2 has all its words, 1 some, 0 none. */
export function matchQuality(query: string, title: string | undefined): number {
  if (!title) return 0;
  const q = normalize(query);
  const t = normalize(title);
  if (!q || !t) return 0;
  const qa = stripArticle(q);
  const ta = stripArticle(t);
  if (t === q || ta === qa) return 4;
  if (t.startsWith(q + ' ') || ta.startsWith(qa + ' ') || (q.length >= 4 && (t.startsWith(q) || ta.startsWith(qa)))) return 3;
  const words = new Set(t.split(' '));
  const qw = qa.split(' ');
  if (qw.every((w) => words.has(w))) return 2;
  return qw.some((w) => w.length >= 3 && words.has(w)) ? 1 : 0;
}

/** Edit distance counting a swap of two neighbouring letters as one edit (optimal string alignment). */
export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  }
  return d[a.length]![b.length]!;
}

/** Typos allowed in a word: none in short words, one from 4 letters, two from 8. */
const slack = (w: string) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);

/** matchQuality with typos: each word of the query is read as the closest word of the title ("nosferetu" →
 *  "nosferatu"); 0 when a word is too far from all of them. */
export function fuzzyQuality(query: string, title: string | undefined): number {
  if (!title) return 0;
  const tw = normalize(title).split(' ');
  const fixed: string[] = [];
  for (const w of normalize(query).split(' ')) {
    let best = tw.includes(w) ? w : undefined;
    for (let i = 0, min = slack(w) + 1; !best && i < tw.length; i++) {
      // The length gap alone is a lower bound of the distance.
      if (Math.abs(tw[i]!.length - w.length) >= min) continue;
      const d = editDistance(w, tw[i]!);
      if (d < min) [min, best] = [d, tw[i]];
    }
    if (!best) return 0;
    fixed.push(best);
  }
  return matchQuality(fixed.join(' '), title);
}

/** TMDB does not forgive typos but matches the last word as a prefix: queries that may find what a misspelled one
 *  missed. Several words: each of the longest left out in turn; one word (or only articles besides): it cut short. */
export function typoQueries(text: string): string[] {
  const words = normalize(text).split(' ').filter(Boolean);
  const content = (w: string) => w.length >= 3 && !ARTICLES.has(w);
  const suspects = [...new Set(words.filter((w) => w.length >= 4))].sort((a, b) => b.length - a.length).slice(0, 3);
  const out = new Set<string>();
  for (const w of suspects) {
    const others = words.filter((o) => o !== w);
    if (others.some(content)) out.add(others.join(' '));
    else if (w.length >= 5) for (const n of [Math.ceil(w.length / 2) + 1, 4]) out.add([...others, w.slice(0, n)].join(' '));
  }
  return [...out];
}

/** "Title 2025" or "Title (2025)": the title and the year. A year alone, or one too far ahead, is part of the title. */
export function splitYear(query: string): { text: string; year?: number } {
  const m = /^(.*\S)\s+\(?((?:18|19|20)\d{2})\)?$/.exec(query.trim());
  const year = m ? Number(m[2]) : 0;
  if (!m || year > new Date().getFullYear() + 3) return { text: query.trim() };
  return { text: m[1]!, year };
}

const yearOf = (h: Hit) => Number((h.release_date || h.first_air_date || '').slice(0, 4)) || undefined;

/** A search result with its score (comparable between films and series of the same query). */
export interface Ranked { hit: Hit; score: number }
const BY_ID = 100;

/** A title asked for by ID: tt…, an IMDb link or a TMDB link. */
async function byId(type: Kind, query: string, language: string): Promise<Ranked[] | undefined> {
  const tmdbLink = /themoviedb\.org\/(movie|tv)\/(\d+)/.exec(query);
  if (tmdbLink) {
    if ((tmdbLink[1] === 'movie') !== (type === 'movie')) return [];
    const hit = await tmdbGet<Hit>(`/${tmdbLink[1]}/${tmdbLink[2]}`, { language }, 86400).catch(() => ({ id: Number(tmdbLink[2]) }));
    return [{ hit, score: BY_ID }];
  }
  const imdb = /^(?:https?:\/\/\S*imdb\.com\/title\/)?(tt\d{5,})\b/.exec(query.trim());
  if (!imdb) return undefined;
  const r = await tmdbGet<{ movie_results?: Hit[]; tv_results?: Hit[] }>(`/find/${imdb[1]}`, { external_source: 'imdb_id', language }, 86400);
  return (type === 'movie' ? r.movie_results : r.tv_results)?.map((hit) => ({ hit, score: BY_ID })) ?? [];
}

/** People whose name is the query ("nolan", "christopher nolan"), best known first; local people count more (an
 *  Italian profile searching "Ficarra" means the Italian comedian, not the American director). */
export function pickPeople(query: string, people: PersonHit[], language: string): Array<{ id: number; score: number; full: boolean }> {
  const lang = language.slice(0, 2);
  const qw = normalize(query).split(' ').filter(Boolean);
  const named = (p: PersonHit) => {
    const words = normalize(p.name).split(' ');
    return qw.length > 0 && qw.every((w) => words.includes(w)) && words.length <= qw.length + 2;
  };
  const scored = people.slice(0, 8).filter(named).map((p) => {
    const kf = p.known_for ?? [];
    const votes = kf.reduce((n, k) => n + (k.vote_count ?? 0), 0);
    const local = kf.filter((k) => k.original_language === lang).length * 2 > kf.length;
    return { id: p.id, local, score: local ? votes * 10 : votes, full: normalize(p.name) === normalize(query) };
  }).filter((p) => p.score >= 100).sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best) return [];
  // A local name first: foreign namesakes are noise.
  return scored.filter((p) => p.score >= best.score * 0.15 && (!best.local || p.local)).slice(0, MAX_PEOPLE);
}

/** Works of a person for one type: roles (not as themselves; in series at least a few episodes, not a guest
 *  spot) and, behind the camera, directing (a film, or several episodes of a series) or creating a series. */
async function personWorks(id: number, type: Kind, ctx: Ctx): Promise<Hit[]> {
  const t = tmdbType(type);
  const res = await tmdbGet<Credits>(`/person/${id}/${t}_credits`, { language: ctx.language }, 86400);
  const cast = (res.cast ?? []).filter((c) => !AS_SELF.test(c.character ?? '') && (t === 'movie' || (c.episode_count ?? 0) >= MIN_EPISODES));
  const crew = (res.crew ?? []).filter((c) => c.job === 'Creator'
    || (c.job === 'Director' && (t === 'movie' || (c.episode_count ?? 0) >= MIN_EPISODES)));
  const seen = new Set<number>();
  return [...cast, ...crew]
    .filter((c) => !c.genre_ids?.some((g) => NOT_WORKS.has(g)) && !seen.has(c.id) && seen.add(c.id))
    .sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0))
    .slice(0, MAX_PER_PERSON);
}

/** Search one type, best first. */
export async function searchTitles(type: Kind, query: string, ctx: Ctx, scope: SearchScope = 'all'): Promise<Ref[]> {
  return (await searchRanked(type, query, ctx, scope)).map((r) => ({ type, tmdb: r.hit.id }));
}

/** Search one type. Titles are ranked by match (any of their names), then votes and current popularity, with a
 *  boost for the year asked; a person's works come first when the query is a name better known than any title. */
export async function searchRanked(type: Kind, query: string, ctx: Ctx, scope: SearchScope = 'all'): Promise<Ranked[]> {
  const keep = (h: Hit) => scope === 'all' || (scope === 'anime') === isAnime(h);
  const ids = await byId(type, query, ctx.language);
  if (ids) return ids;

  const { text, year } = splitYear(query);
  const path = `/search/${tmdbType(type)}`;
  const yearParam = type === 'movie' ? 'primary_release_year' : 'first_air_date_year';
  const base = { language: ctx.language, include_adult: false };
  const empty: Page = { results: [] };
  const english = !ctx.language.startsWith('en');
  const [p1, p2, dated, typed, en, people] = await Promise.all([
    tmdbGet<Page>(path, { ...base, query: text }, TTL),
    tmdbGet<Page>(path, { ...base, query: text, page: 2 }, TTL).catch(() => empty),
    year ? tmdbGet<Page>(path, { ...base, query: text, [yearParam]: year }, TTL).catch(() => empty) : empty,
    // "Wonder Woman 1984" is a title, not a year: the query as typed too.
    year ? tmdbGet<Page>(path, { ...base, query }, TTL).catch(() => empty) : empty,
    // English titles count for the match ("attack on titan" → L'attacco dei giganti).
    english ? tmdbGet<Page>(path, { ...base, language: 'en-US', query: text }, TTL).catch(() => empty) : empty,
    year ? { results: [] as PersonHit[] } : tmdbGet<{ results?: PersonHit[] }>('/search/person', { ...base, query: text }, TTL)
      .catch(() => ({ results: [] as PersonHit[] })),
  ]);

  const enTitle = new Map((en.results ?? []).map((h) => [h.id, h.title ?? h.name]));
  const namesOf = (h: Hit) => [h.title ?? h.name, h.original_title ?? h.original_name, enTitle.get(h.id)];
  const qualityOf = (h: Hit) => Math.max(...namesOf(h).map((n) => Math.max(matchQuality(text, n), year ? matchQuality(query, n) : 0)));
  // "Wonder Woman 1984": a title that is the whole query, year included, is the one asked for.
  const wholeTitle = (h: Hit) => !!year && namesOf(h).some((n) => matchQuality(query, n) === 4);
  const hits = new Map<number, { hit: Hit; rank: number; quality: number }>();
  for (const page of [dated, p1, p2, typed, en]) {
    for (const [i, h] of (page.results ?? []).entries()) {
      if (hits.has(h.id)) continue;
      const quality = qualityOf(h);
      // The extra searches made for a year match loosely ("dune 2021": anything from 2021): only real matches.
      if ((page === dated || page === typed) && quality < 2) continue;
      hits.set(h.id, { hit: h, rank: i, quality });
    }
  }
  // Nothing close and known (a typo: "nosferetu"; "interstelar" is also an unknown short film), and not a person's
  // name: what TMDB finds for queries without the typo, kept only if each word is a letter or two away from the
  // title, one step below a title matched as typed.
  const picked = pickPeople(text, people.results ?? [], ctx.language);
  const close = [...hits.values()].some((h) => h.quality >= 2 && (h.hit.vote_count ?? 0) >= KNOWN);
  if (!close && !picked.length) {
    const pages = await Promise.all(typoQueries(text).map((q) => tmdbGet<Page>(path, { ...base, query: q }, TTL).catch(() => empty)));
    for (const page of pages) {
      for (const [i, h] of (page.results ?? []).entries()) {
        const quality = Math.max(...namesOf(h).map((n) => fuzzyQuality(text, n))) - 1;
        if (quality < 1 || (hits.get(h.id)?.quality ?? 0) >= quality) continue;
        hits.set(h.id, { hit: h, rank: i, quality });
      }
    }
  }
  const scoreOf = ({ hit: h, rank, quality }: { hit: Hit; rank: number; quality: number }) => {
    const y = yearOf(h);
    return quality * 1.5
      + Math.log10((h.vote_count ?? 0) + 1)
      + 0.5 * Math.log10((h.popularity ?? 0) + 1)
      + (wholeTitle(h) || (year && y === year) ? 3 : year && y && Math.abs(y - year) === 1 ? 1 : 0)
      // TMDB's own order breaks near ties.
      + 0.3 * (1 - Math.min(rank, 20) / 20);
  };
  const titles = [...hits.values()].filter((h) => keep(h.hit)).map((h) => ({ hit: h.hit, score: scoreOf(h) }));

  const works = await Promise.all(picked.map((p) => personWorks(p.id, type, ctx).catch(() => [] as Hit[])));
  // Best known works first, whoever's they are (a minor namesake's titles end up at the bottom).
  const byPeople = works.flat().sort((a, b) => (b.vote_count ?? 0) - (a.vote_count ?? 0));
  const topTitle = Math.max(0, ...titles.map((t) => t.hit.vote_count ?? 0));
  // A well-known title named exactly as the query is what was asked for ("dune": the film, not an actress called
  // Nea Dune with bit parts in big films), unless the query is the person's whole name.
  const exactTitle = titles.some((t) => qualityOf(t.hit) === 4 && (t.hit.vote_count ?? 0) >= 1000);
  const peopleFirst = !!picked.length && picked[0]!.score > topTitle && (picked[0]!.full || !exactTitle);
  // People's works above every title or below them all, in their own order.
  const scores = titles.map((t) => t.score);
  const n = byPeople.length || 1;
  const fromPeople = byPeople.filter(keep).map((hit, i) => ({
    hit,
    score: peopleFirst ? Math.max(0, ...scores) + 2 - i / n : Math.min(0, ...scores) - 1 - i / n,
  }));
  const seen = new Set<number>();
  return [...titles, ...fromPeople].sort((a, b) => b.score - a.score).filter((r) => !seen.has(r.hit.id) && seen.add(r.hit.id));
}
