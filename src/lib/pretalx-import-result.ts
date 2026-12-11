/**
 * The result of a pretalx import, handed from the import route to the shifts page in a
 * short-lived cookie. Only the server sets it, so a crafted link can't make the page show
 * made-up results, and nothing variable (speaker names, titles) goes in the URL.
 * @since 2026-12-07
 */

export const PRETALX_IMPORT_COOKIE = 'pretalx-import-result';
/** Long enough to survive the redirect and a reload or two */
export const PRETALX_IMPORT_COOKIE_MAX_AGE = 5 * 60;

/** Lines kept per list for display; the rest are only counted (and logged in full) */
export const MAX_LISTED_LINES = 10;
/** Longest line kept, in characters */
export const MAX_LINE_LENGTH = 200;
/** Stay well under the ~4KB browsers allow for a cookie, name and attributes included */
const MAX_COOKIE_VALUE_BYTES = 3000;

const COUNT_KEYS = [
  'sessionCount',
  'createdCount',
  'updatedCount',
  'assignedCount',
  'unmatchedSpeakerCount',
  'skippedCount',
  'notInScheduleCount',
  'overlapCount'
] as const;

export type PretalxImportCounts = Record<(typeof COUNT_KEYS)[number], number>;

export interface PretalxImportResult {
  counts: PretalxImportCounts;
  /** Speakers on overlapping shifts, one line each */
  overlaps: string[];
  /** Speakers with no matching volunteer account, one line each */
  unmatchedSpeakers: string[];
}

/** Shortens by whole characters, so an emoji is never cut in half (which encoding rejects) */
const truncate = (text: string): string => {
  const chars = Array.from(text);
  return chars.length > MAX_LINE_LENGTH ? `${chars.slice(0, MAX_LINE_LENGTH - 1).join('')}…` : text;
};

/** At most MAX_LISTED_LINES strings, each cut to length; anything that isn't a string dropped */
const toLines = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((line): line is string => typeof line === 'string')
        .slice(0, MAX_LISTED_LINES)
        .map(truncate)
    : [];

/**
 * Encodes a result as a cookie value, shortening and dropping lines until it fits
 * @param result - The import's counts and lists
 * @returns The cookie value
 */
export const encodePretalxImportResult = (result: PretalxImportResult): string => {
  const overlaps = toLines(result.overlaps);
  const unmatchedSpeakers = toLines(result.unmatchedSpeakers);
  const encode = () =>
    encodeURIComponent(JSON.stringify({ counts: result.counts, overlaps, unmatchedSpeakers }));
  let value = encode();
  // Trim the longer list first, so both keep some lines
  while (value.length > MAX_COOKIE_VALUE_BYTES && overlaps.length + unmatchedSpeakers.length > 0) {
    (overlaps.length >= unmatchedSpeakers.length ? overlaps : unmatchedSpeakers).pop();
    value = encode();
  }
  return value;
};

/**
 * Reads a result back from its cookie value
 * @param value - The cookie value, if the cookie is set
 * @returns The result, or null if the cookie is missing or not a valid result
 */
export const decodePretalxImportResult = (
  value: string | undefined
): PretalxImportResult | null => {
  if (!value) {
    return null;
  }
  try {
    const parsed = JSON.parse(decodeURIComponent(value));
    const counts = Object.fromEntries(
      COUNT_KEYS.map((key) => {
        const count = Number(parsed?.counts?.[key] ?? 0);
        return [key, Number.isFinite(count) && count >= 0 ? count : 0];
      })
    ) as PretalxImportCounts;
    return {
      counts,
      overlaps: toLines(parsed?.overlaps),
      unmatchedSpeakers: toLines(parsed?.unmatchedSpeakers)
    };
  } catch {
    return null;
  }
};
