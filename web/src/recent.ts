// Search page: the last searches and the last titles opened, kept in this browser (per profile, as names and posters
// follow the profile's language).
export interface RecentTitle { type: 'movie' | 'series'; id: string; name: string; poster?: string; year?: string }
export interface Recent { searches: string[]; titles: RecentTitle[] }

const KEY = 'myshelf.recent';
const MAX_SEARCHES = 8;
const MAX_TITLES = 16;

function all(): Record<string, Recent> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Recent>) : {};
  } catch {
    return {};
  }
}

function save(slug: string, r: Recent): Recent {
  const data = all();
  data[slug] = r;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable */
  }
  return r;
}

export function loadRecent(slug: string): Recent {
  const r = all()[slug];
  return { searches: Array.isArray(r?.searches) ? r.searches : [], titles: Array.isArray(r?.titles) ? r.titles : [] };
}

export function addSearch(slug: string, q: string): Recent {
  const r = loadRecent(slug);
  const text = q.trim();
  if (!text) return r;
  const searches = [text, ...r.searches.filter((s) => s.toLowerCase() !== text.toLowerCase())].slice(0, MAX_SEARCHES);
  return save(slug, { ...r, searches });
}

export function addTitle(slug: string, t: RecentTitle): Recent {
  const r = loadRecent(slug);
  const titles = [t, ...r.titles.filter((x) => !(x.id === t.id && x.type === t.type))].slice(0, MAX_TITLES);
  return save(slug, { ...r, titles });
}

export function clearRecent(slug: string): Recent {
  return save(slug, { searches: [], titles: [] });
}

export function removeSearch(slug: string, q: string): Recent {
  const r = loadRecent(slug);
  return save(slug, { ...r, searches: r.searches.filter((s) => s !== q) });
}
