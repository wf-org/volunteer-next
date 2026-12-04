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
});
