import { render, screen } from '@testing-library/react';
import LogList from '.';

// Shows which message was chosen and with what values
jest.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}${JSON.stringify(values)}` : key
}));

const base = {
  at: new Date('2026-12-04T12:00:00Z'),
  details: { shiftTitle: 'Gate', teamName: 'Greeters' }
};

const descriptionOf = (entry: Partial<LogEntry>) => {
  render(<LogList entries={[{ id: '1', ...base, ...entry } as LogEntry]} />);
  return screen.getByRole('listitem').textContent ?? '';
};

describe('LogList', () => {
  it('shows a message when there are no entries', () => {
    render(<LogList entries={[]} />);
    expect(screen.getByText('empty')).toBeInTheDocument();
  });

  it('describes a volunteer cancelling their own shift', () => {
    const text = descriptionOf({
      type: 'shift.volunteer_removed',
      actorId: 'u1',
      actorName: 'Sam',
      userId: 'u1',
      userName: 'Sam'
    });
    expect(text).toContain('volunteerRemovedSelf');
    expect(text).toContain('"user":"Sam"');
  });

  it('describes an admin removing someone else', () => {
    const text = descriptionOf({
      type: 'shift.volunteer_removed',
      actorId: 'admin',
      actorName: 'Ana',
      userId: 'u1',
      userName: 'Sam'
    });
    expect(text).toContain('volunteerRemovedOther');
    expect(text).toContain('"actor":"Ana"');
  });

  it('describes a signup made by the system', () => {
    const text = descriptionOf({ type: 'shift.volunteer_added', userId: 'u1', userName: 'Sam' });
    expect(text).toContain('volunteerAddedSystem');
  });

  it('describes a team-lead role with its team', () => {
    const text = descriptionOf({
      type: 'role.added',
      actorId: 'admin',
      actorName: 'Ana',
      userId: 'u1',
      userName: 'Sam',
      details: {
        teamName: 'Greeters',
        role: { type: 'team-lead', eventId: 'e1', teamId: 't1' }
      }
    });
    expect(text).toContain('roleAdded');
    expect(text).toContain('roleTeamLead');
  });

  it('describes a failed email with its attempt count', () => {
    const text = descriptionOf({
      type: 'email.failed',
      details: {},
      email: { to: 'v@example.com', subject: 'Your shifts', retries: 2 }
    });
    expect(text).toContain('emailFailed');
    expect(text).toContain('"count":2');
    expect(text).toContain('category.email');
  });
  it('lists what a shift edit changed', () => {
    const text = descriptionOf({
      type: 'shift.updated',
      actorId: 'u1',
      actorName: 'Kate',
      details: {
        shiftTitle: 'Dinner Runner',
        teamName: 'Kitchen',
        changes: [
          { field: 'startTime', from: '17:00', to: '17:30' },
          { field: 'eventDay', from: '2027-05-28', to: '2027-05-29' },
          { field: 'isActive', from: true, to: false },
          { field: 'requirements', added: ['Food Handler'], removed: [] }
        ]
      }
    });
    expect(text).toContain('shiftUpdated');
    expect(text).toContain('change.startTime{"from":"17:00","to":"17:30"}');
    expect(text).toContain('change.eventDay{"from":"Fri, May 28","to":"Sat, May 29"}');
    expect(text).toContain('change.deactivated');
    expect(text).toContain('change.requires{"names":"Food Handler"}');
  });

  it('shows older edit entries without a list of changes', () => {
    const text = descriptionOf({ type: 'shift.updated', details: { previousTitle: 'Old' } });
    expect(text).toContain('shiftRenamed');
    expect(text).not.toContain('change.');
  });
  it('lists what an event edit changed', () => {
    const text = descriptionOf({
      type: 'event.updated',
      actorId: 'u1',
      actorName: 'Kate',
      details: {
        eventName: 'Spring',
        changes: [
          { field: 'timeFormat', from: '24h', to: '12h' },
          { field: 'endDate', from: '2027-05-31', to: '2027-06-01' },
          { field: 'logo' }
        ]
      }
    });
    expect(text).toContain('eventUpdated{"actor":"Kate","event":"Spring"}');
    expect(text).toContain('change.field{"field":"field.timeFormat","from":"24h","to":"12h"}');
    expect(text).toContain('"from":"Mon, May 31","to":"Tue, Jun 1"');
    expect(text).toContain('change.fieldChanged{"field":"field.logo"}');
    expect(text).toContain('category.event');
  });

  it('says when an organiser was removed by an event save', () => {
    const text = descriptionOf({
      type: 'role.removed',
      actorName: 'Kate',
      actorId: 'u1',
      userName: 'Adam',
      details: { role: { type: 'organiser', eventId: 'e1' }, via: 'event.updated' }
    });
    expect(text).toContain('roleRemovedByEventSave');
    expect(text).toContain('"user":"Adam"');
  });

  it('describes a deleted team with what went with it', () => {
    const text = descriptionOf({
      type: 'team.deleted',
      details: { teamName: 'Kitchen', shiftCount: 4, signupCount: 9 }
    });
    expect(text).toContain('teamDeleted');
    expect(text).toContain('"team":"Kitchen","shiftCount":4,"signupCount":9');
    expect(text).toContain('category.team');
  });

  it('describes a qualification given to a user, with its team', () => {
    const text = descriptionOf({
      type: 'qualification.granted',
      userName: 'Sam',
      details: { qualificationName: 'First Aid', teamName: 'Medical' }
    });
    expect(text).toContain('qualificationGranted');
    expect(text).toContain('"user":"Sam"');
    expect(text).toMatch(/shiftWithTeam.*First Aid.*Medical/);
    expect(text).toContain('category.qualification');
  });

  it('lists what a qualification edit changed', () => {
    const text = descriptionOf({
      type: 'qualification.updated',
      details: {
        qualificationName: 'First Aid',
        changes: [{ field: 'team', from: null, to: 'Medical' }, { field: 'errorMessage' }]
      }
    });
    expect(text).toContain(
      'change.field{"field":"field.team","from":"change.none","to":"Medical"}'
    );
    expect(text).toContain('change.fieldChanged{"field":"field.errorMessage"}');
  });
});
