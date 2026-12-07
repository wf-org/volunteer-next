import { validateExistingShift, validateNewShift } from './shift-validator';

const createFormData = (data: Record<string, string | string[]>): FormData => {
  const formData = new FormData();
  Object.entries(data).forEach(([key, value]) => {
    if (value === undefined) return;

    if (Array.isArray(value)) {
      value.forEach((v) => formData.append(key, v));
    } else {
      formData.append(key, value);
    }
  });
  return formData;
};

describe('validateNewShift', () => {
  it('validates a valid shift', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: ['qualification-id']
    });

    const result = validateNewShift(formData);

    expect(result).toEqual({
      teamId: 'team-123',
      title: 'Morning Shift',
      description: '',
      eventDay: 1,
      startTime: '08:00',
      durationHours: 4,
      minVolunteers: 2,
      maxVolunteers: 5,
      isActive: true,
      allowOverlap: false,
      requirements: ['qualification-id']
    });
  });

  it('reads the allow-overlap checkbox', () => {
    const result = validateNewShift(
      createFormData({
        teamId: 'team-123',
        title: 'On call',
        'shift-day': '1',
        'shift-time': '08:00',
        durationHours: '12',
        minVolunteers: '1',
        maxVolunteers: '1',
        allowOverlap: 'on'
      })
    );
    expect(result.allowOverlap).toBe(true);
  });

  it('throws an error if teamId is missing', () => {
    const formData = createFormData({
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift teamId is required');
  });

  it('throws an error if title is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift title is required');
  });

  it('throws an error if shift-day is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift day is required');
  });

  it('throws an error if shift-day is not a valid number', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': 'invalid',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift day must be a valid number');
  });

  it('throws an error if durationHours is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift durationHours is required');
  });

  it('throws an error if durationHours is not a positive number', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '-1',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow(
      'Shift durationHours must be a positive multiple of 0.25'
    );
  });

  it('accepts quarter-hour durationHours and volunteerHours', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '1.5',
      volunteerHours: '0.75',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    const result = validateNewShift(formData);

    expect(result.durationHours).toBe(1.5);
    expect(result.volunteerHours).toBe(0.75);
  });

  it('throws an error if durationHours is not a quarter-hour increment', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '1.3',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow(
      'Shift durationHours must be a positive multiple of 0.25'
    );
  });

  it('throws an error if volunteerHours is not a positive number', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      volunteerHours: '0',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow(
      'Shift volunteerHours must be a positive multiple of 0.25 when provided'
    );
  });

  it('treats blank volunteerHours as unset', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      volunteerHours: '',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    const result = validateNewShift(formData);

    expect(result.volunteerHours).toBeUndefined();
  });

  it('throws an error if minVolunteers is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift minVolunteers is required');
  });

  it('throws an error if minVolunteers is not a non-negative integer', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '-1',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow(
      'Shift minVolunteers must be a non-negative integer'
    );
  });

  it('throws an error if maxVolunteers is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow('Shift maxVolunteers is required');
  });

  it('throws an error if maxVolunteers is less than minVolunteers', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '5',
      maxVolunteers: '2',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateNewShift(formData)).toThrow(
      'Shift maxVolunteers must be an integer greater than or equal to minVolunteers'
    );
  });

  it('sets isActive to false if not provided', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      requirements: []
    });

    const result = validateNewShift(formData);

    expect(result.isActive).toBe(false);
  });

  it('sets requirements to empty array if none selected', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on'
    });

    const result = validateNewShift(formData);

    expect(result.requirements).toEqual([]);
  });
});

describe('validateExistingShift', () => {
  it('validates a valid existing shift', () => {
    const formData = createFormData({
      id: 'shift-123',
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      volunteerHours: '3',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    const result = validateExistingShift(formData);

    expect(result).toEqual({
      id: 'shift-123',
      teamId: 'team-123',
      title: 'Morning Shift',
      description: '',
      eventDay: 1,
      startTime: '08:00',
      durationHours: 4,
      volunteerHours: 3,
      minVolunteers: 2,
      maxVolunteers: 5,
      isActive: true,
      allowOverlap: false,
      requirements: []
    });
  });

  it('throws an error if id is missing', () => {
    const formData = createFormData({
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateExistingShift(formData)).toThrow('Shift ID is required');
  });

  it('throws an error if id is empty', () => {
    const formData = createFormData({
      id: '',
      teamId: 'team-123',
      title: 'Morning Shift',
      'shift-day': '1',
      'shift-time': '08:00',
      durationHours: '4',
      minVolunteers: '2',
      maxVolunteers: '5',
      isActive: 'on',
      requirements: []
    });

    expect(() => validateExistingShift(formData)).toThrow('Shift ID is required');
  });
});
