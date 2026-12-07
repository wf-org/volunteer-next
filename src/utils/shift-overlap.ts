/**
 * Working out which shifts overlap in time. Same rule as the signup check in
 * getOverlappingShiftsForVolunteer: shifts that only touch (one ends as the next starts)
 * don't overlap.
 * @since 2026-12-04
 */

type TimedShift = Pick<
  ShiftInfo,
  'id' | 'eventDay' | 'startTime' | 'durationHours' | 'allowOverlap'
>;

/** Start and end of a shift, in minutes from the start of the event's first day */
const getShiftSpan = (shift: TimedShift): [number, number] => {
  const [hours, minutes] = shift.startTime.split(':').map(Number);
  const start = shift.eventDay * 24 * 60 + hours * 60 + minutes;
  return [start, start + Number(shift.durationHours) * 60];
};

/**
 * Finds the shifts that overlap a given shift
 * @param target - The shift to check
 * @param shifts - The shifts to check it against; the target itself is ignored
 * @returns The shifts from the list that overlap the target, in the order given
 */
export const findOverlappingShifts = <T extends TimedShift>(
  target: TimedShift,
  shifts: T[]
): T[] => {
  // A shift marked allowOverlap (e.g. on-call) never clashes, on either side
  if (target.allowOverlap) return [];
  const [start, end] = getShiftSpan(target);
  return shifts.filter((shift) => {
    if (shift.id === target.id || shift.allowOverlap) return false;
    const [otherStart, otherEnd] = getShiftSpan(shift);
    return otherStart < end && start < otherEnd;
  });
};
