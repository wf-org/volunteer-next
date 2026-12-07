import { abbreviateName, userToVolunteer } from './volunteer';

jest.mock('@/service/user-service', () => ({
  getUser: jest.fn()
}));

const profile = (overrides: Partial<PermissionsProfile> = {}): PermissionsProfile => ({
  userId: 'viewer-id',
  admin: false,
  organiser: false,
  'team-lead': false,
  ...overrides
});

const user: User = {
  id: 'user-id',
  name: 'Jane Quinn Smith',
  chosenName: 'Jane Smith',
  email: 'jane@example.com',
  roles: []
};

describe('abbreviateName', () => {
  it.each([
    ['Jane Smith', 'Jane S.'],
    ['Jane Quinn Smith', 'Jane S.'],
    ['  Jane   smith  ', 'Jane S.'],
    ['Jane S.', 'Jane S.'],
    ['Jane', 'Jane'],
    ['', '']
  ])('abbreviates %j to %j', (name, expected) => {
    expect(abbreviateName(name)).toBe(expected);
  });
});

describe('userToVolunteer display name', () => {
  it('shortens the name for volunteers', () => {
    const volunteer = userToVolunteer(user, profile());
    expect(volunteer.displayName).toBe('Jane S.');
    expect(volunteer.fullName).toBeUndefined();
  });

  it.each<[string, Partial<PermissionsProfile>]>([
    ['admins', { admin: true }],
    ['team leads', { 'team-lead': true }],
    ['organizers', { organiser: true }]
  ])('shows the full chosen name to %s', (_, overrides) => {
    const volunteer = userToVolunteer(user, profile(overrides));
    expect(volunteer.displayName).toBe('Jane Smith');
    expect(volunteer.fullName).toBe('Jane Quinn Smith');
  });

  it('shows a volunteer their own full name', () => {
    const volunteer = userToVolunteer(user, profile({ userId: 'user-id' }));
    expect(volunteer.displayName).toBe('Jane Smith');
  });
});
