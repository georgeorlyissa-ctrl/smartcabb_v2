/** Campagne de vœux Bonne année 2027 (site vitrine). */
export const NEW_YEAR_2027_STORAGE_KEY = 'smartcabb_newyear_2027_seen_v1';
export const NEW_YEAR_2027_START = new Date('2026-12-20T00:00:00').getTime();
export const NEW_YEAR_2027_END = new Date('2027-01-31T23:59:59').getTime();

export function isNewYear2027Active(now: number = Date.now()): boolean {
  return now >= NEW_YEAR_2027_START && now <= NEW_YEAR_2027_END;
}
