/** YYYY-MM-DD in UTC. */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86400_000);
}

/** ISO week label, e.g. 2026-W48. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * Expand relative dates in a parameter value: "$today", "$today-30d", "$today+2w", "$today-6m".
 * Lets discover catalogs use rolling windows ("last 90 days") instead of fixed dates.
 */
export function expandDate(value: string, now = new Date()): string {
  return value.replace(/\$today(?:([+-])(\d+)([dwmy]))?/g, (_m, sign?: string, n?: string, unit?: string) => {
    if (!sign) return isoDate(now);
    const k = (sign === '-' ? -1 : 1) * Number(n);
    const d = new Date(now.getTime());
    if (unit === 'd') d.setUTCDate(d.getUTCDate() + k);
    else if (unit === 'w') d.setUTCDate(d.getUTCDate() + 7 * k);
    else if (unit === 'm') d.setUTCMonth(d.getUTCMonth() + k);
    else d.setUTCFullYear(d.getUTCFullYear() + k);
    return isoDate(d);
  });
}
