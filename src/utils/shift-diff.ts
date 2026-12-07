/**
 * Field-by-field changes between two versions of a shift, stored in the activity log's
 * details so the Log tab can say what an edit changed.
 */

export type ShiftChange =
  | { field: 'title' | 'startTime'; from: string; to: string }
  /** Dates as YYYY-MM-DD, or "day N" when the event's start date isn't known */
  | { field: 'eventDay'; from: string; to: string }
  | { field: 'durationHours' | 'minVolunteers' | 'maxVolunteers'; from: number; to: number }
  | { field: 'volunteerHours'; from: number | null; to: number | null }
  | { field: 'isActive'; from: boolean; to: boolean }
  /** Only that it changed: the text can be long */
  | { field: 'description' }
  /** Qualification names (or IDs when a name isn't known) */
  | { field: 'requirements'; added: string[]; removed: string[] };

type ShiftFields = Omit<ShiftInfo, 'id' | 'teamId'>;

interface Options {
  /** Turns an event day into what's stored, e.g. its date */
  dayLabel?: (day: EventDay) => string;
  /** Turns a qualification ID into its name */
  qualificationName?: (id: QualificationId) => string;
}

/**
 * Lists what changed from one version of a shift to the next. Empty if nothing did.
 */
export const diffShifts = (
  previous: ShiftFields,
  next: ShiftFields,
  { dayLabel = (day) => `day ${day + 1}`, qualificationName = (id) => id }: Options = {}
): ShiftChange[] => {
  const changes: ShiftChange[] = [];

  if (previous.title !== next.title) {
    changes.push({ field: 'title', from: previous.title, to: next.title });
  }
  if ((previous.description ?? '') !== (next.description ?? '')) {
    changes.push({ field: 'description' });
  }
  if (previous.eventDay !== next.eventDay) {
    changes.push({
      field: 'eventDay',
      from: dayLabel(previous.eventDay),
      to: dayLabel(next.eventDay)
    });
  }
  if (previous.startTime !== next.startTime) {
    changes.push({ field: 'startTime', from: previous.startTime, to: next.startTime });
  }
  for (const field of ['durationHours', 'minVolunteers', 'maxVolunteers'] as const) {
    if (Number(previous[field]) !== Number(next[field])) {
      changes.push({ field, from: Number(previous[field]), to: Number(next[field]) });
    }
  }
  const previousHours = previous.volunteerHours ?? null;
  const nextHours = next.volunteerHours ?? null;
  if (previousHours !== nextHours) {
    changes.push({ field: 'volunteerHours', from: previousHours, to: nextHours });
  }
  if (previous.isActive !== next.isActive) {
    changes.push({ field: 'isActive', from: previous.isActive, to: next.isActive });
  }

  const before = new Set(previous.requirements ?? []);
  const after = new Set(next.requirements ?? []);
  const added = [...after].filter((id) => !before.has(id)).map(qualificationName);
  const removed = [...before].filter((id) => !after.has(id)).map(qualificationName);
  if (added.length > 0 || removed.length > 0) {
    changes.push({ field: 'requirements', added, removed });
  }

  return changes;
};

/** Reads changes back out of an activity log entry's details */
export const getShiftChanges = (details: Record<string, unknown>): ShiftChange[] =>
  Array.isArray(details.changes) ? (details.changes as ShiftChange[]) : [];
