import { isDeferredTemplate, renderDeferredEmail } from './deferred-email';
import { renderTemplate } from '@/email/template';
import { getEventsById } from '@/service/event-service';
import { getShiftsForVolunteer } from '@/service/shift-service';
import { getTeamsForEvent } from '@/service/team-service';
import { getUser } from '@/service/user-service';

jest.mock('@/email/template', () => ({ renderTemplate: jest.fn() }));
jest.mock('@/service/event-service', () => ({ getEventsById: jest.fn() }));
jest.mock('@/service/shift-service', () => ({ getShiftsForVolunteer: jest.fn() }));
jest.mock('@/service/team-service', () => ({ getTeamsForEvent: jest.fn() }));
jest.mock('@/service/user-service', () => ({ getUser: jest.fn() }));

const event = { id: 'event-1', name: 'Fest' } as EventInfo;
const user = { id: 'user-1', email: 'v@example.com', chosenName: 'Vee' } as User;
const shifts = [{ id: 'shift-1' }] as ShiftInfo[];
const teams = [{ id: 'team-1' }] as TeamInfo[];
const params = { eventId: 'event-1', userId: 'user-1' };

describe('renderDeferredEmail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (getEventsById as jest.Mock).mockResolvedValue([event]);
    (getUser as jest.Mock).mockResolvedValue(user);
    (getShiftsForVolunteer as jest.Mock).mockResolvedValue(shifts);
    (getTeamsForEvent as jest.Mock).mockResolvedValue(teams);
    (renderTemplate as jest.Mock).mockResolvedValue({ subject: 'S', body: '<p>B</p>' });
  });

  it("builds the shift email from the volunteer's current shifts", async () => {
    await expect(renderDeferredEmail('ShiftEmail', params)).resolves.toEqual({
      to: 'v@example.com',
      subject: 'S',
      body: '<p>B</p>'
    });
    expect(getShiftsForVolunteer).toHaveBeenCalledWith('event-1', 'user-1');
    expect(renderTemplate).toHaveBeenCalledWith('ShiftEmail', {
      name: 'Vee',
      event,
      shifts,
      teams
    });
  });

  it('has nothing to send when every shift was cancelled', async () => {
    (getShiftsForVolunteer as jest.Mock).mockResolvedValue([]);
    await expect(renderDeferredEmail('ShiftEmail', params)).resolves.toBeNull();
    expect(renderTemplate).not.toHaveBeenCalled();
  });

  it('has nothing to send when the event is gone', async () => {
    (getEventsById as jest.Mock).mockResolvedValue([]);
    await expect(renderDeferredEmail('ShiftEmail', params)).resolves.toBeNull();
  });

  it('has nothing to send when the user is deleted', async () => {
    (getUser as jest.Mock).mockResolvedValue({ ...user, deletedAt: new Date() });
    await expect(renderDeferredEmail('ShiftEmail', params)).resolves.toBeNull();
  });
});

describe('isDeferredTemplate', () => {
  it('accepts known templates only', () => {
    expect(isDeferredTemplate('ShiftEmail')).toBe(true);
    expect(isDeferredTemplate('NotifyEmail')).toBe(false);
    expect(isDeferredTemplate('toString')).toBe(false);
    expect(isDeferredTemplate(undefined)).toBe(false);
  });
});
