/**
 * Field-by-field changes for events, teams and qualifications, stored in the activity
 * log's details (as `changes`) so the Log tab can say what an edit changed. Shifts have
 * their own (shift-diff.ts) because their days, times and requirements need converting.
 */

type Value = string | number | boolean | null;

/** A changed field with its old and new values, or without them for long or binary values */
export type FieldChange = { field: string; from?: Value; to?: Value };

/** How to compare and record a field: its value, or only that it changed */
type FieldSpec<T> = 'value' | 'changedOnly' | ((record: T) => Value);

const toValue = (value: unknown): Value => {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  return JSON.stringify(value);
};

/**
 * Lists the fields that differ between two versions of a record, in the order given.
 * Empty if nothing did.
 */
export const diffRecords = <T extends object>(
  previous: T,
  next: T,
  fields: Partial<Record<keyof T & string, FieldSpec<T>>> & Record<string, FieldSpec<T>>
): FieldChange[] => {
  const changes: FieldChange[] = [];
  for (const [field, spec] of Object.entries(fields)) {
    const read = (record: T) =>
      toValue(typeof spec === 'function' ? spec(record) : record[field as keyof T]);
    const from = read(previous);
    const to = read(next);
    if (from === to) continue;
    changes.push(spec === 'changedOnly' ? { field } : { field, from, to });
  }
  return changes;
};

/** The fields recorded when an event is edited */
export const EVENT_FIELDS = {
  name: 'value',
  slug: 'value',
  startDate: 'value',
  endDate: 'value',
  timeFormat: 'value',
  requiredVolunteerHours: 'value',
  logo: 'changedOnly',
  logoDark: 'changedOnly',
  favicon: 'changedOnly'
} as const satisfies Partial<Record<keyof EventInfo, FieldSpec<EventInfo>>>;

/** The fields recorded when a team is edited */
export const TEAM_FIELDS = {
  name: 'value',
  slug: 'value',
  description: 'changedOnly',
  contactAddress: 'value'
} as const satisfies Partial<Record<keyof TeamInfo, FieldSpec<TeamInfo>>>;

/** Reads changes back out of an activity log entry's details */
export const getRecordChanges = (details: Record<string, unknown>): FieldChange[] =>
  Array.isArray(details.changes) ? (details.changes as FieldChange[]) : [];
