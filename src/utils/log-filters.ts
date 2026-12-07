/**
 * Utility functions for handling LogFilters
 * @since 2026-12-04
 */

import { normalise } from './list';

const CATEGORIES: ActivityCategory[] = [
  'signup',
  'shift',
  'role',
  'event',
  'team',
  'qualification',
  'email'
];
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toDate = (value: string | undefined): string | undefined =>
  value && DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(value)) ? value : undefined;

/**
 * Converts a record of string values (like from Next.js page props) to a LogFilters object.
 * Invalid values are dropped rather than passed on to the database.
 * @param record A searchParams record like nextjs pageprops provides
 * @returns LogFilters object constructed from the record
 */
export function recordToLogFilters(
  record: Record<string, string | string[] | undefined>
): LogFilters {
  const category = normalise(record['category']);
  const eventId = normalise(record['eventId']);
  const searchQuery = normalise(record['searchQuery'])?.trim();
  return {
    category: CATEGORIES.includes(category as ActivityCategory)
      ? (category as ActivityCategory)
      : undefined,
    eventId: eventId && UUID_PATTERN.test(eventId) ? eventId : undefined,
    searchQuery: searchQuery || undefined,
    from: toDate(normalise(record['from'])),
    to: toDate(normalise(record['to']))
  };
}

/**
 * Converts URLSearchParams to a LogFilters object
 * @param searchParams URLSearchParams from the current URL
 * @returns LogFilters object constructed from the search parameters
 */
export const paramsToLogFilters = (searchParams: URLSearchParams): LogFilters =>
  recordToLogFilters(Object.fromEntries(searchParams.entries()));

/**
 * Gets the page number from a searchParams record
 * @param record A searchParams record like nextjs pageprops provides
 * @returns The page number, from 1
 */
export const recordToLogPage = (record: Record<string, string | string[] | undefined>): number => {
  const page = Number(normalise(record['page']));
  return Number.isInteger(page) && page > 1 ? page : 1;
};
