/**
 * Email address helpers
 */

/**
 * Normalises an email address for comparing and storing: trimmed and lowercased
 * @param email The email address
 * @returns The normalised email address
 */
export const normaliseEmail = (email: string): string => email.trim().toLowerCase();

/**
 * Normalises an email address that may be missing
 * @param email The email address, if any
 * @returns The normalised email address, or null if there is none
 */
export const normaliseOptionalEmail = (email: string | null | undefined): string | null =>
  email ? normaliseEmail(email) || null : null;
