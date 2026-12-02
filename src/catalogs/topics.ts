// Ready-made topics for TMDB /discover rows: TMDB keywords (with_keywords) that work as sub-genres, e.g. for
// documentaries, which TMDB keeps as a single genre. Names are in the editor's locales (discover.topic_<key>).
export const TOPICS: Array<{ key: string; keyword: number; name: string }> = [
  { key: 'nature', keyword: 221355, name: 'nature documentary' },
  { key: 'wildlife', keyword: 9902, name: 'wildlife' },
  { key: 'true_crime', keyword: 33722, name: 'true crime' },
  { key: 'celebrity', keyword: 6562, name: 'celebrity' },
  { key: 'music', keyword: 283297, name: 'music' },
  { key: 'sports', keyword: 6075, name: 'sports' },
  { key: 'history', keyword: 282633, name: 'history' },
  { key: 'food', keyword: 10637, name: 'food' },
  { key: 'travel', keyword: 9935, name: 'travel' },
  { key: 'science', keyword: 287067, name: 'science' },
  { key: 'biography', keyword: 5565, name: 'biography' },
  { key: 'politics', keyword: 6078, name: 'politics' },
];
