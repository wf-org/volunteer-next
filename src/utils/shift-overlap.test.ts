import { findOverlappingShifts } from './shift-overlap';

const shift = (id: string, eventDay: number, startTime: string, durationHours: number) => ({
  id,
  eventDay,
  startTime: startTime as TimeString,
  durationHours
});

describe('findOverlappingShifts', () => {
  const target = shift('target', 1, '10:00', 2); // day 1, 10:00-12:00

  it.each([
    ['starts inside', shift('a', 1, '11:00', 2), true],
    ['ends inside', shift('a', 1, '09:00', 2), true],
    ['contains it', shift('a', 1, '08:00', 6), true],
    ['same times', shift('a', 1, '10:00', 2), true],
    ['ends as it starts', shift('a', 1, '08:00', 2), false],
    ['starts as it ends', shift('a', 1, '12:00', 1), false],
    ['same time, another day', shift('a', 2, '10:00', 2), false],
    ['overnight into it', shift('a', 0, '22:00', 13), true],
    ['quarter hours', shift('a', 1, '11:45', 0.25), true]
  ])('%s: %p', (_, other, overlaps) => {
    expect(findOverlappingShifts(target, [other])).toEqual(overlaps ? [other] : []);
  });

  it('never counts a shift that allows overlap, on either side', () => {
    const clash = shift('a', 1, '11:00', 2);
    expect(findOverlappingShifts({ ...target, allowOverlap: true }, [clash])).toEqual([]);
    expect(findOverlappingShifts(target, [{ ...clash, allowOverlap: true }])).toEqual([]);
  });

  it('ignores the shift itself', () => {
    expect(findOverlappingShifts(target, [target])).toEqual([]);
  });

  it('handles durations stored as numeric strings', () => {
    const other = { ...shift('a', 1, '11:00', 1), durationHours: '1.50' as unknown as number };
    expect(findOverlappingShifts(target, [other])).toEqual([other]);
  });
});
