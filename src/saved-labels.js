export const SAVED_LABEL_TTL_MS = 30 * 60 * 1000;

export function activeSavedLabels(entries, now = Date.now()) {
  if (!Array.isArray(entries)) return [];
  return entries.filter(entry => Number.isFinite(entry?.expires) && entry.expires > now);
}
