import { diffShifts, getShiftChanges } from './shift-diff';

const base = {
  title: 'Dinner Runner',
  description: 'Carry food',
  eventDay: 1,
  startTime: '17:00' as TimeString,
  durationHours: 2,
  volunteerHours: undefined,
  minVolunteers: 2,
  maxVolunteers: 4,
  isActive: true,
  requirements: ['q-food'] as QualificationId[]
};

describe('diffShifts', () => {
  it('returns nothing when no field changed', () => {
    expect(diffShifts(base, { ...base, requirements: [...base.requirements] })).toEqual([]);
  });

  it('lists each changed field with old and new values', () => {
    const next = {
      ...base,
      title: 'Dinner Runner (late)',
      startTime: '17:30' as TimeString,
      maxVolunteers: 6,
      volunteerHours: 3,
      isActive: false
    };
    expect(diffShifts(base, next)).toEqual([
      { field: 'title', from: 'Dinner Runner', to: 'Dinner Runner (late)' },
      { field: 'startTime', from: '17:00', to: '17:30' },
      { field: 'maxVolunteers', from: 4, to: 6 },
      { field: 'volunteerHours', from: null, to: 3 },
      { field: 'isActive', from: true, to: false }
    ]);
  });

  it('records only that the description changed, not its text', () => {
    expect(diffShifts(base, { ...base, description: 'Carry plates' })).toEqual([
      { field: 'description' }
    ]);
  });

  it('treats a missing description as empty', () => {
    expect(diffShifts({ ...base, description: undefined }, { ...base, description: '' })).toEqual(
      []
    );
  });

  it('labels days with the given function', () => {
    expect(
      diffShifts(base, { ...base, eventDay: 2 }, { dayLabel: (day) => `2027-05-${27 + day}` })
    ).toEqual([{ field: 'eventDay', from: '2027-05-28', to: '2027-05-29' }]);
  });

  it('defaults day labels to 1-based day numbers', () => {
    expect(diffShifts(base, { ...base, eventDay: 0 })).toEqual([
      { field: 'eventDay', from: 'day 2', to: 'day 1' }
    ]);
  });

  it('lists added and removed requirements by name', () => {
    const names: Record<string, string> = { 'q-food': 'Food Handler', 'q-med': 'First Aid' };
    expect(
      diffShifts(
        base,
        { ...base, requirements: ['q-med'] },
        { qualificationName: (id) => names[id] ?? id }
      )
    ).toEqual([{ field: 'requirements', added: ['First Aid'], removed: ['Food Handler'] }]);
  });

  it('compares durations numerically', () => {
    expect(diffShifts(base, { ...base, durationHours: '2' as unknown as number })).toEqual([]);
  });
});

describe('getShiftChanges', () => {
  it('returns the stored changes, or none for older entries', () => {
    expect(getShiftChanges({ changes: [{ field: 'description' }] })).toEqual([
      { field: 'description' }
    ]);
    expect(getShiftChanges({ previousTitle: 'Old' })).toEqual([]);
  });
});
