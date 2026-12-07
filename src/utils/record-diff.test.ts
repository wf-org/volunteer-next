import { diffRecords, EVENT_FIELDS, getRecordChanges, TEAM_FIELDS } from './record-diff';

const event: EventInfo = {
  id: 'e1',
  name: 'Spring',
  slug: 'spring',
  startDate: new Date('2027-05-27T00:00:00Z'),
  endDate: new Date('2027-05-31T00:00:00Z'),
  timeFormat: '24h',
  requiredVolunteerHours: 5,
  logo: '/api/image/a.png'
};

describe('diffRecords', () => {
  it('returns nothing when no recorded field changed', () => {
    expect(
      diffRecords(event, { ...event, startDate: new Date(event.startDate) }, EVENT_FIELDS)
    ).toEqual([]);
  });

  it('records old and new values, with dates as YYYY-MM-DD', () => {
    const next = {
      ...event,
      timeFormat: '12h' as const,
      endDate: new Date('2027-06-01T00:00:00Z'),
      requiredVolunteerHours: 6
    };
    expect(diffRecords(event, next, EVENT_FIELDS)).toEqual([
      { field: 'endDate', from: '2027-05-31', to: '2027-06-01' },
      { field: 'timeFormat', from: '24h', to: '12h' },
      { field: 'requiredVolunteerHours', from: 5, to: 6 }
    ]);
  });

  it('records only that an image changed, including being added or removed', () => {
    expect(
      diffRecords(event, { ...event, logo: '/api/image/b.png', favicon: '/f.ico' }, EVENT_FIELDS)
    ).toEqual([{ field: 'logo' }, { field: 'favicon' }]);
  });

  it('treats empty strings and missing values alike', () => {
    const team: TeamInfo = {
      id: 't1',
      eventId: 'e1',
      name: 'Kitchen',
      slug: 'kitchen',
      description: '',
      contactAddress: 'k@example.org'
    };
    expect(
      diffRecords(team, { ...team, description: undefined as unknown as string }, TEAM_FIELDS)
    ).toEqual([]);
    expect(diffRecords(team, { ...team, description: 'Cooks', name: 'Food' }, TEAM_FIELDS)).toEqual(
      [{ field: 'name', from: 'Kitchen', to: 'Food' }, { field: 'description' }]
    );
  });

  it('reads derived values from a function', () => {
    const names: Record<string, string> = { t1: 'Kitchen', t2: 'Medical' };
    const qual = { name: 'First Aid', teamId: 't1' };
    expect(
      diffRecords(qual, { ...qual, teamId: 't2' }, { team: (q) => names[q.teamId] ?? null })
    ).toEqual([{ field: 'team', from: 'Kitchen', to: 'Medical' }]);
  });
});

describe('getRecordChanges', () => {
  it('returns stored changes, or none', () => {
    expect(getRecordChanges({ changes: [{ field: 'logo' }] })).toEqual([{ field: 'logo' }]);
    expect(getRecordChanges({})).toEqual([]);
  });
});
