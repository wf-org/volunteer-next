import {
  stringToTime,
  eventDayToDate,
  dateToEventDay,
  addHoursToTimeString,
  eventDayTimeToDate,
  to12HourTimeString
} from './datetime';

describe('datetime utilities', () => {
  describe('stringToTime', () => {
    it('should convert valid HH:MM string to TimeString', () => {
      expect(stringToTime('12:34')).toBe('12:34');
    });

    it('should throw an error for invalid time format', () => {
      expect(() => stringToTime('25:00')).toThrow('Invalid time format, expected HH:MM(:SS)?');
      expect(() => stringToTime('12:60')).toThrow('Invalid time format, expected HH:MM(:SS)?');
      expect(() => stringToTime('abc')).toThrow('Invalid time format, expected HH:MM(:SS)?');
    });
  });

  describe('eventDayToDate', () => {
    it('should calculate the correct date for an event day', () => {
      const eventStartDate = new Date('2023-01-01');
      expect(eventDayToDate(eventStartDate, 0).toISOString()).toBe(
        new Date('2023-01-01').toISOString()
      );
      expect(eventDayToDate(eventStartDate, 1).toISOString()).toBe(
        new Date('2023-01-02').toISOString()
      );
      expect(eventDayToDate(eventStartDate, 5).toISOString()).toBe(
        new Date('2023-01-06').toISOString()
      );
    });
  });

  describe('dateToEventDay', () => {
    it('should calculate the correct event day for a given date', () => {
      const eventStartDate = new Date('2023-01-01');
      expect(dateToEventDay(eventStartDate, new Date('2023-01-01'))).toBe(0);
      expect(dateToEventDay(eventStartDate, new Date('2023-01-02'))).toBe(1);
      expect(dateToEventDay(eventStartDate, new Date('2023-01-06'))).toBe(5);
    });
  });

  describe('addHoursToTimeString', () => {
    it('should add hours to a time string correctly', () => {
      expect(addHoursToTimeString('12:00', 2)).toBe('14:00');
      expect(addHoursToTimeString('23:30', 2)).toBe('01:30');
      expect(addHoursToTimeString('00:15', 25)).toBe('01:15');
    });

    it('should add partial hours to a time string', () => {
      expect(addHoursToTimeString('12:00', 1.5)).toBe('13:30');
      expect(addHoursToTimeString('23:45', 0.25)).toBe('00:00');
      expect(addHoursToTimeString('08:10', 2.75)).toBe('10:55');
    });
  });

  describe('eventDayTimeToDate', () => {
    it('should calculate the correct Date object for an event day and time', () => {
      const eventStartDate = new Date('2023-01-01');
      const result = eventDayTimeToDate(eventStartDate, 1, '12:30');
      expect(result.toISOString()).toBe(new Date('2023-01-02T12:30:00.000Z').toISOString());
    });
  });

  describe('to12HourTimeString', () => {
    it('should format morning, noon, and midnight times in 12-hour format', () => {
      expect(to12HourTimeString('09:05')).toBe('9:05 AM');
      expect(to12HourTimeString('12:30')).toBe('12:30 PM');
      expect(to12HourTimeString('00:15')).toBe('12:15 AM');
    });
  });
});

describe('formatShiftWhen', () => {
  const { formatShiftWhen } = jest.requireActual('./datetime');
  const event = { startDate: new Date('2026-07-03T00:00:00Z'), timeFormat: '24h' as const };

  it('gives the day and start–end time', () => {
    expect(formatShiftWhen(event, { eventDay: 1, startTime: '10:00', durationHours: 2 })).toBe(
      'Sat, Jul 4, 10:00–12:00'
    );
  });

  it('uses the event 12-hour format and partial hours', () => {
    expect(
      formatShiftWhen(
        { ...event, timeFormat: '12h' },
        { eventDay: 0, startTime: '21:30', durationHours: 1.5 }
      )
    ).toBe('Fri, Jul 3, 9:30 PM–11:00 PM');
  });

  it('wraps past midnight', () => {
    expect(formatShiftWhen(event, { eventDay: 0, startTime: '22:00', durationHours: 8 })).toBe(
      'Fri, Jul 3, 22:00–06:00'
    );
  });
});
