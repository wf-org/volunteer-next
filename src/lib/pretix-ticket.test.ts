import { getPretixAttendeesForEvent } from './pretix-ticket';

describe('getPretixAttendeesForEvent', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env = { ...originalEnv };
    process.env.PRETIX_API_TOKEN = 'token';
    process.env.PRETIX_ORGANIZER = 'org';
    process.env.PRETIX_API_BASE_URL = 'https://tickets.example.org';
    delete process.env.PRETIX_REQUIRED_ITEM_IDS;
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  const mockOrders = (...pages: unknown[][]) => {
    const fetchSpy = jest.fn();
    pages.forEach((results, i) =>
      fetchSpy.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          results,
          next: i < pages.length - 1 ? `https://tickets.example.org/next?page=${i + 2}` : null
        })
      })
    );
    global.fetch = fetchSpy as unknown as typeof fetch;
    return fetchSpy;
  };

  it('requests paid orders for the event', async () => {
    const fetchSpy = mockOrders([]);

    await getPretixAttendeesForEvent('my-event');

    const url = new URL(fetchSpy.mock.calls[0][0].toString());
    expect(url.pathname).toBe('/api/v1/organizers/org/events/my-event/orders/');
    expect(url.searchParams.get('status')).toBe('p');
    expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe('Token token');
  });

  it('throws when required config is missing', async () => {
    delete process.env.PRETIX_API_TOKEN;
    delete process.env.PRETIX_ORGANIZER;
    delete process.env.PRETIX_API_BASE_URL;
    delete process.env.OAUTH_DISCOVERY_URL;

    await expect(getPretixAttendeesForEvent('my-event')).rejects.toThrow(
      'Pretix config is incomplete'
    );
  });

  it('accepts Pretix config values that contain inline comments', async () => {
    process.env.PRETIX_API_TOKEN = 'token # comment';
    process.env.PRETIX_ORGANIZER = 'org # comment';
    process.env.PRETIX_API_BASE_URL = 'https://tickets.example.org # comment';
    const fetchSpy = mockOrders([]);

    await getPretixAttendeesForEvent('my-event');

    const url = new URL(fetchSpy.mock.calls[0][0].toString());
    expect(url.origin).toBe('https://tickets.example.org');
    expect(url.pathname).toBe('/api/v1/organizers/org/events/my-event/orders/');
    expect(fetchSpy.mock.calls[0][1].headers.Authorization).toBe('Token token');
  });

  it('throws when Pretix returns an error', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: false, status: 500 }) as unknown as typeof fetch;

    await expect(getPretixAttendeesForEvent('my-event')).rejects.toThrow('Pretix API returned 500');
  });

  it('ignores testmode orders', async () => {
    mockOrders([
      {
        status: 'p',
        testmode: true,
        positions: [{ canceled: false, attendee_email: 'person@example.org' }]
      }
    ]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([]);
  });

  it('ignores canceled positions', async () => {
    mockOrders([
      {
        status: 'p',
        testmode: false,
        positions: [
          { canceled: true, attendee_email: 'gone@example.org' },
          { canceled: false, attendee_email: 'kept@example.org' }
        ]
      }
    ]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([
      { email: 'kept@example.org', name: undefined }
    ]);
  });

  it('skips positions with no attendee or purchaser email', async () => {
    mockOrders([{ status: 'p', testmode: false, positions: [{ canceled: false }] }]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([]);
  });

  it('uses the attendee email rather than the purchaser email', async () => {
    mockOrders([
      {
        status: 'p',
        testmode: false,
        email: 'buyer@example.org',
        positions: [{ canceled: false, attendee_email: ' Person@Example.org ' }]
      }
    ]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([
      { email: 'person@example.org', name: undefined }
    ]);
  });

  it("treats a ticket with no attendee email as the purchaser's", async () => {
    mockOrders([
      {
        status: 'p',
        testmode: false,
        email: 'buyer@example.org',
        positions: [{ canceled: false, attendee_email: null }]
      }
    ]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([
      { email: 'buyer@example.org', name: undefined }
    ]);
  });

  it('returns unique attendees across paginated paid orders', async () => {
    const fetchSpy = mockOrders(
      [
        {
          status: 'p',
          testmode: false,
          positions: [
            { canceled: false, attendee_email: 'person@example.org', attendee_name: 'Person One' }
          ]
        }
      ],
      [
        {
          status: 'p',
          testmode: false,
          positions: [
            { canceled: false, attendee_email: 'person@example.org' },
            { canceled: false, attendee_email: 'other@example.org', attendee_name: 'Other Person' }
          ]
        }
      ]
    );

    const result = await getPretixAttendeesForEvent('my-event');

    expect(result).toEqual([
      { email: 'person@example.org', name: 'Person One' },
      { email: 'other@example.org', name: 'Other Person' }
    ]);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('filters attendees by PRETIX_REQUIRED_ITEM_IDS when configured', async () => {
    process.env.PRETIX_REQUIRED_ITEM_IDS = '42';
    mockOrders([
      {
        status: 'p',
        testmode: false,
        positions: [
          { canceled: false, item: 7, attendee_email: 'skip@example.org' },
          { canceled: false, item: 42, attendee_email: 'keep@example.org' }
        ]
      }
    ]);

    await expect(getPretixAttendeesForEvent('my-event')).resolves.toEqual([
      { email: 'keep@example.org', name: undefined }
    ]);
  });
});
