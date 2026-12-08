import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import {
  addEmailTickets,
  addTickets,
  clearTicketsForOrders,
  saveTicketSyncHistory,
  removeShiftsForLostTickets,
  getLastSuccessfulSync,
  getTicketRequirementsForEvent
} from '@/service/ticketing-service';
import {
  getOrderPositionTickets,
  syncEventTicketHolders,
  syncTickets,
  syncTicketsForOrders
} from './ticketing';

// --- Mocks -----------------------------------------------------------------

jest.mock('@/db', () => ({ __esModule: true, inTransaction: jest.fn() }));

jest.mock('@/service/pretix-service', () => ({
  getOrders: jest.fn(),
  getOrganiser: jest.fn(),
  getOrganisers: jest.fn()
}));

jest.mock('@/service/ticketing-service', () => ({
  ...jest.requireActual('@/service/ticketing-service'),
  addTickets: jest.fn(),
  addEmailTickets: jest.fn(),
  clearTicketsForOrders: jest.fn(),
  saveTicketSyncHistory: jest.fn(),
  removeShiftsForLostTickets: jest.fn(),
  getLastSuccessfulSync: jest.fn(),
  getTicketRequirementsForEvent: jest.fn()
}));

const mockInTransaction = inTransaction as unknown as jest.Mock;
const mockGetOrders = getOrders as unknown as jest.Mock;
const mockGetOrganiser = getOrganiser as unknown as jest.Mock;
const mockGetOrganisers = getOrganisers as unknown as jest.Mock;
const mockAddTickets = addTickets as unknown as jest.Mock;
const mockAddEmailTickets = addEmailTickets as unknown as jest.Mock;
const mockClearTicketsForOrders = clearTicketsForOrders as unknown as jest.Mock;
const mockSaveHistory = saveTicketSyncHistory as unknown as jest.Mock;
const mockRemoveShiftsForLostTickets = removeShiftsForLostTickets as unknown as jest.Mock;
const mockGetLastSuccessfulSync = getLastSuccessfulSync as unknown as jest.Mock;
const mockGetTicketRequirementsForEvent = getTicketRequirementsForEvent as unknown as jest.Mock;

// --- Environment ---------------------------------------------------------------

const ENV_KEYS = ['TICKETING_PROVIDER', 'PRETIX_ORGANISER', 'OAUTH_PROVIDER_ID'] as const;
const originalEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

/** Sets an environment variable, or removes it. (Assigning undefined would store the string "undefined".) */
const setEnv = (key: (typeof ENV_KEYS)[number], value?: string) => {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
};

// --- Fixtures and helpers -------------------------------------------------------

/** Stands in for the PoolClient that inTransaction hands to its callback. */
const client = { name: 'transaction-client' };

const makeTicket = (
  organiser: string,
  event: string,
  id: number,
  orderCode: string = 'ABC12'
): OrderedTicket => ({
  provider: 'pretix',
  organiser,
  event,
  id,
  orderRef: `${organiser}/${event}/${orderCode}`
});

/** One order position per item id. */
const positions = (...items: number[]) =>
  items.map((item, index) => ({ id: index + 1, item, canceled: false }));

const makeOrder = (overrides: Record<string, unknown> = {}) => ({
  code: 'ABC12',
  event: 'festival-2026',
  status: 'p',
  customer: 'cust-1',
  positions: positions(11),
  ...overrides
});

const canceledOrder = (overrides: Record<string, unknown> = {}) =>
  makeOrder({ status: 'c', ...overrides });

/** Wraps orders in the Order+Organiser pairs that syncTicketsForOrders takes. */
const forOrganiser = (organiser: string, ...orders: Record<string, unknown>[]) =>
  orders.map((order) => ({ organiser, order: order as unknown as PretixOrder }));

/**
 * Sets up Pretix with the given organisers (keys) and their orders (values).
 * getOrders is called with an organiser slug and returns that organiser's orders.
 */
const setupPretix = (ordersByOrganiser: Record<string, unknown[]>) => {
  const organisers = Object.keys(ordersByOrganiser).map((slug) => ({ slug, name: slug }));
  mockGetOrganisers.mockResolvedValue(organisers);
  mockGetOrganiser.mockImplementation(async (slug: string) =>
    organisers.find((organiser) => organiser.slug === slug)
  );
  mockGetOrders.mockImplementation(async ({ organiser }: { organiser: string }) => ({
    data: ordersByOrganiser[organiser] ?? [],
    timestamp: '1900-01-01T00:00:00Z'
  }));
};

/** The pairs passed to a mocked add function, held (third argument not true) or canceled. */
const pairsAdded = <T>(mock: jest.Mock, canceled: boolean): [T, Ticket][] =>
  mock.mock.calls.filter((call) => (call[2] === true) === canceled).flatMap((call) => call[0]);

/** Every held [account, ticket] pair that was passed to addTickets. */
const savedTickets = () => pairsAdded<AccountId>(mockAddTickets, false);

/** Every held [email, ticket] pair that was passed to addEmailTickets. */
const savedEmailTickets = () => pairsAdded<string>(mockAddEmailTickets, false);

/** Every canceled [account, ticket] pair that was passed to addTickets. */
const canceledTickets = () => pairsAdded<AccountId>(mockAddTickets, true);

/** Every canceled [email, ticket] pair that was passed to addEmailTickets. */
const canceledEmailTickets = () => pairsAdded<string>(mockAddEmailTickets, true);

/** The orders' tickets as they were before the sync, returned by clearTicketsForOrders. */
const previouslyHeld = (
  accounts: [AccountId, OrderedTicket][],
  emails: [string, OrderedTicket][] = []
) => mockClearTicketsForOrders.mockResolvedValue({ accounts, emails });

beforeEach(() => {
  jest.resetAllMocks();
  setEnv('TICKETING_PROVIDER', 'pretix');
  setEnv('PRETIX_ORGANISER', undefined);
  setEnv('OAUTH_PROVIDER_ID', 'pretix-auth');
  jest.spyOn(console, 'error').mockImplementation(() => {});

  mockInTransaction.mockImplementation(async (callback: (client: unknown) => unknown) =>
    callback(client)
  );
  mockGetOrganisers.mockResolvedValue([]);
  mockGetOrders.mockResolvedValue([]);
  mockAddTickets.mockResolvedValue(undefined);
  mockAddEmailTickets.mockResolvedValue(undefined);
  mockClearTicketsForOrders.mockResolvedValue({ accounts: [], emails: [] });
  mockRemoveShiftsForLostTickets.mockResolvedValue([]);
  mockSaveHistory.mockResolvedValue(undefined);
  mockGetLastSuccessfulSync.mockResolvedValue({});
  mockGetTicketRequirementsForEvent.mockResolvedValue([]);
});

afterAll(() => {
  ENV_KEYS.forEach((key) => setEnv(key, originalEnv[key]));
  jest.restoreAllMocks();
});

// --- syncTickets -------------------------------------------------------------------

describe('syncTickets', () => {
  describe('when ticketing is not enabled', () => {
    it.each([[undefined], [''], ['eventbrite']])(
      'does nothing when TICKETING_PROVIDER is %p',
      async (value) => {
        setEnv('TICKETING_PROVIDER', value);

        await expect(syncTickets()).resolves.toBeUndefined();

        expect(mockGetOrganisers).not.toHaveBeenCalled();
        expect(mockGetOrganiser).not.toHaveBeenCalled();
        expect(mockGetOrders).not.toHaveBeenCalled();
        expect(mockInTransaction).not.toHaveBeenCalled();
      }
    );

    it('does nothing when OAUTH_PROVIDER_ID is not set', async () => {
      setEnv('OAUTH_PROVIDER_ID', undefined);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(mockGetOrganisers).not.toHaveBeenCalled();
      expect(mockInTransaction).not.toHaveBeenCalled();
    });
  });

  describe('which organisers are synced', () => {
    it('syncs every organiser when PRETIX_ORGANISER is not set', async () => {
      setupPretix({ 'org-a': [], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganisers).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).not.toHaveBeenCalled();
      expect(mockGetOrders).toHaveBeenCalledTimes(2);
      expect(mockGetOrders).toHaveBeenCalledWith({ organiser: 'org-a' });
      expect(mockGetOrders).toHaveBeenCalledWith({ organiser: 'org-b' });
    });

    it('syncs only the configured organiser when PRETIX_ORGANISER is set', async () => {
      setEnv('PRETIX_ORGANISER', 'org-b');
      setupPretix({ 'org-a': [makeOrder()], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganiser).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).toHaveBeenCalledWith('org-b');
      expect(mockGetOrganisers).not.toHaveBeenCalled();
      expect(mockGetOrders).toHaveBeenCalledTimes(1);
      expect(mockGetOrders).toHaveBeenCalledWith({ organiser: 'org-b' });
    });

    it('syncs every organiser when PRETIX_ORGANISER is an empty string', async () => {
      setEnv('PRETIX_ORGANISER', '');
      setupPretix({ 'org-a': [], 'org-b': [] });

      await syncTickets();

      expect(mockGetOrganisers).toHaveBeenCalledTimes(1);
      expect(mockGetOrganiser).not.toHaveBeenCalled();
    });

    it('fetches the orders of all organisers concurrently', async () => {
      const resolvers: Array<(orders: unknown[]) => void> = [];
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation(
        () => new Promise<unknown[]>((resolve) => resolvers.push(resolve))
      );

      const pending = syncTickets();
      // Let the organiser lookup settle. Neither getOrders promise has resolved yet.
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockGetOrders).toHaveBeenCalledTimes(2);

      resolvers.forEach((resolve) => resolve([]));
      await pending;
    });
  });

  describe('handing the orders over to be synced', () => {
    it('marks each order with the organiser it came from, and syncs them all in one transaction', async () => {
      setupPretix({
        'org-a': [makeOrder({ customer: 'cust-1', positions: positions(11) })],
        'org-b': [makeOrder({ customer: 'cust-2', event: 'meetup', positions: positions(31) })]
      });

      await syncTickets();

      expect(mockInTransaction).toHaveBeenCalledTimes(1);
      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
          ['cust-2', makeTicket('org-b', 'meetup', 31)]
        ],
        client
      );
    });

    it('still records a successful sync when Pretix has no orders at all', async () => {
      setupPretix({ 'org-a': [] });

      await syncTickets();

      expect(mockSaveHistory).toHaveBeenCalledWith(
        'pretix',
        ['org-a'],
        'success',
        '1900-01-01T00:00:00Z',
        client
      );
    });

    it('does not open a transaction until every organiser’s orders have been fetched', async () => {
      let resolveOrgB!: (orders: { data: unknown[] }) => void;
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation(({ organiser }) =>
        organiser === 'org-a'
          ? Promise.resolve({ data: [makeOrder()] })
          : new Promise<{ data: unknown[] }>((resolve) => (resolveOrgB = resolve))
      );

      const pending = syncTickets();
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockInTransaction).not.toHaveBeenCalled();

      resolveOrgB({ data: [] });
      await pending;

      expect(mockInTransaction).toHaveBeenCalledTimes(1);
    });
  });

  describe('failures', () => {
    it('logs the error and resolves, rather than throwing, when the organisers cannot be loaded', async () => {
      const error = new Error('pretix is down');
      mockGetOrganisers.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('logs the error and saves nothing when the configured organiser cannot be loaded', async () => {
      setEnv('PRETIX_ORGANISER', 'org-x');
      const error = new Error('organiser not found');
      mockGetOrganiser.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
    });

    it('saves nothing, not even the other organisers’ tickets, when one organiser’s orders cannot be fetched', async () => {
      const error = new Error('no access to org-b');
      mockGetOrganisers.mockResolvedValue([
        { slug: 'org-a', name: 'A' },
        { slug: 'org-b', name: 'B' }
      ]);
      mockGetOrders.mockImplementation(async ({ organiser }) => {
        if (organiser === 'org-b') {
          throw error;
        }
        return { data: [makeOrder()] };
      });

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockInTransaction).not.toHaveBeenCalled();
      expect(mockAddTickets).not.toHaveBeenCalled();
    });

    it('logs the error and resolves when saving the tickets fails', async () => {
      setupPretix({ 'org-a': [makeOrder()] });
      const error = new Error('insert failed');
      mockAddTickets.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('logs the error and resolves when the transaction itself fails', async () => {
      setupPretix({ 'org-a': [makeOrder()] });
      const error = new Error('could not begin transaction');
      mockInTransaction.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
    });

    it('logs the error and resolves when removing the shifts fails', async () => {
      setupPretix({ 'org-a': [canceledOrder()] });
      previouslyHeld([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
      const error = new Error('delete failed');
      mockRemoveShiftsForLostTickets.mockRejectedValue(error);

      await expect(syncTickets()).resolves.toBeUndefined();

      expect(console.error).toHaveBeenCalledWith('Failed to sync tickets', error);
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });
  });
});

// --- syncTicketsForOrders ------------------------------------------------------------

describe('syncTicketsForOrders', () => {
  describe('when ticketing is not enabled', () => {
    it.each([[undefined], [''], ['eventbrite']])(
      'does nothing when TICKETING_PROVIDER is %p',
      async (value) => {
        setEnv('TICKETING_PROVIDER', value);

        await expect(
          syncTicketsForOrders(forOrganiser('org-a', makeOrder()))
        ).resolves.toBeUndefined();

        expect(mockInTransaction).not.toHaveBeenCalled();
      }
    );

    it('does nothing when OAUTH_PROVIDER_ID is not set', async () => {
      setEnv('OAUTH_PROVIDER_ID', undefined);

      await expect(
        syncTicketsForOrders(forOrganiser('org-a', makeOrder()))
      ).resolves.toBeUndefined();

      expect(mockInTransaction).not.toHaveBeenCalled();
    });
  });

  describe('who holds each ticket', () => {
    it('gives a position with an attendee email to that email, normalised', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            positions: [{ id: 1, item: 11, canceled: false, attendee_email: ' Guest@Example.ORG ' }]
          })
        )
      );

      expect(savedEmailTickets()).toEqual([
        ['guest@example.org', makeTicket('org-a', 'festival-2026', 11)]
      ]);
      expect(savedTickets()).toEqual([]);
    });

    it.each([[undefined], [null], [''], ['  ']])(
      'gives a position with attendee email %p to the order’s customer account',
      async (attendee_email) => {
        await syncTicketsForOrders(
          forOrganiser(
            'org-a',
            makeOrder({ positions: [{ id: 1, item: 11, canceled: false, attendee_email }] })
          )
        );

        expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
        expect(savedEmailTickets()).toEqual([]);
      }
    );

    it('splits one order’s positions between attendees and the customer', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            customer: 'cust-1',
            positions: [
              { id: 1, item: 11, canceled: false, attendee_email: null },
              { id: 2, item: 12, canceled: false, attendee_email: 'friend@example.org' }
            ]
          })
        )
      );

      expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
      expect(savedEmailTickets()).toEqual([
        ['friend@example.org', makeTicket('org-a', 'festival-2026', 12)]
      ]);
    });

    it('still gives attendees their tickets when the order has no customer account', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            customer: null,
            positions: [
              { id: 1, item: 11, canceled: false, attendee_email: 'a@example.org' },
              { id: 2, item: 12, canceled: false }
            ]
          })
        )
      );

      expect(savedEmailTickets()).toEqual([
        ['a@example.org', makeTicket('org-a', 'festival-2026', 11)]
      ]);
      expect(savedTickets()).toEqual([]);
    });
  });

  describe('which positions become tickets', () => {
    it('creates one ticket per position of a paid order', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', makeOrder({ positions: positions(11, 12) }))
      );

      expect(mockAddTickets).toHaveBeenCalledWith(
        [
          ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
          ['cust-1', makeTicket('org-a', 'festival-2026', 12)]
        ],
        client
      );
    });

    it('uses the position’s item id as the ticket id and the order’s event as the ticket event', async () => {
      await syncTicketsForOrders(
        forOrganiser('org-a', makeOrder({ event: 'workshop', positions: positions(21) }))
      );

      expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'workshop', 21)]]);
    });

    it('marks each ticket with the organiser it was paired with', async () => {
      await syncTicketsForOrders([
        ...forOrganiser('org-a', makeOrder({ customer: 'cust-1', positions: positions(11) })),
        ...forOrganiser(
          'org-b',
          makeOrder({ customer: 'cust-2', event: 'meetup', positions: positions(31) })
        )
      ]);

      expect(savedTickets()).toEqual([
        ['cust-1', makeTicket('org-a', 'festival-2026', 11)],
        ['cust-2', makeTicket('org-b', 'meetup', 31)]
      ]);
    });

    it.each([['n'], ['e']])('creates no tickets for orders with status "%s"', async (status) => {
      await syncTicketsForOrders(forOrganiser('org-a', makeOrder({ status })));

      expect(savedTickets()).toEqual([]);
      expect(savedEmailTickets()).toEqual([]);
      expect(canceledTickets()).toEqual([]);
      expect(canceledEmailTickets()).toEqual([]);
    });

    it('saves the tickets of a canceled order as canceled, not held', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          canceledOrder({
            positions: [
              { id: 1, item: 11, canceled: false },
              { id: 2, item: 12, canceled: false, attendee_email: 'a@example.org' }
            ]
          })
        )
      );

      expect(savedTickets()).toEqual([]);
      expect(savedEmailTickets()).toEqual([]);
      expect(canceledTickets()).toEqual([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
      expect(canceledEmailTickets()).toEqual([
        ['a@example.org', makeTicket('org-a', 'festival-2026', 12)]
      ]);
      expect(mockAddTickets).toHaveBeenCalledWith(expect.any(Array), client, true);
    });

    it('saves canceled positions of a paid order as canceled', async () => {
      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            positions: [
              { id: 1, item: 11, canceled: false },
              { id: 2, item: 12, canceled: true, attendee_email: 'gone@example.org' }
            ]
          })
        )
      );

      expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
      expect(savedEmailTickets()).toEqual([]);
      expect(canceledEmailTickets()).toEqual([
        ['gone@example.org', makeTicket('org-a', 'festival-2026', 12)]
      ]);
    });
  });

  describe('replacing each order’s tickets', () => {
    it('clears the tickets of every order it was given, whatever its status', async () => {
      await syncTicketsForOrders([
        ...forOrganiser(
          'org-a',
          makeOrder({ code: 'A' }),
          canceledOrder({ code: 'B' }),
          makeOrder({ code: 'C', status: 'n' })
        ),
        ...forOrganiser('org-b', makeOrder({ code: 'D', event: 'meetup' }))
      ]);

      expect(mockClearTicketsForOrders).toHaveBeenCalledWith(
        [
          'org-a/festival-2026/A',
          'org-a/festival-2026/B',
          'org-a/festival-2026/C',
          'org-b/meetup/D'
        ],
        client
      );
    });

    it('clears, then adds the current tickets, then removes shifts, all in one transaction', async () => {
      previouslyHeld([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);

      await syncTicketsForOrders(forOrganiser('org-a', canceledOrder({ code: 'ABC12' })));

      const callOrder = [
        mockClearTicketsForOrders,
        mockAddTickets,
        mockAddEmailTickets,
        mockRemoveShiftsForLostTickets
      ].map((mock) => mock.mock.invocationCallOrder[0]);
      expect(callOrder.every((n) => typeof n === 'number')).toBe(true);
      expect(callOrder).toEqual([...callOrder].sort((a, b) => a - b));
      expect(mockInTransaction).toHaveBeenCalledTimes(1);
      expect(mockAddTickets.mock.calls[0][1]).toBe(client);
      expect(mockAddEmailTickets.mock.calls[0][1]).toBe(client);
    });
  });

  describe('removing the shifts of volunteers who lose a ticket', () => {
    it('passes on the tickets of a canceled order, with the OAuth provider id', async () => {
      const ticket = makeTicket('org-a', 'festival-2026', 11);
      previouslyHeld([['cust-1', ticket]], [['a@example.org', ticket]]);

      await syncTicketsForOrders(forOrganiser('org-a', canceledOrder()));

      expect(mockRemoveShiftsForLostTickets).toHaveBeenCalledWith(
        [['cust-1', ticket]],
        'pretix-auth',
        client,
        [['a@example.org', ticket]]
      );
    });

    it('treats a ticket that moved to a new attendee email as lost by the old one', async () => {
      const ticket = makeTicket('org-a', 'festival-2026', 11);
      previouslyHeld([], [['old@example.org', ticket]]);

      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            positions: [{ id: 1, item: 11, canceled: false, attendee_email: 'new@example.org' }]
          })
        )
      );

      expect(savedEmailTickets()).toEqual([['new@example.org', ticket]]);
      expect(mockRemoveShiftsForLostTickets).toHaveBeenCalledWith([], 'pretix-auth', client, [
        ['old@example.org', ticket]
      ]);
    });

    it('treats a ticket that moved from the customer to an attendee as lost by the customer', async () => {
      const ticket = makeTicket('org-a', 'festival-2026', 11);
      previouslyHeld([['cust-1', ticket]]);

      await syncTicketsForOrders(
        forOrganiser(
          'org-a',
          makeOrder({
            positions: [{ id: 1, item: 11, canceled: false, attendee_email: 'a@example.org' }]
          })
        )
      );

      expect(mockRemoveShiftsForLostTickets).toHaveBeenCalledWith(
        [['cust-1', ticket]],
        'pretix-auth',
        client,
        []
      );
    });

    it('does not check anything when every previous ticket is still held', async () => {
      previouslyHeld([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);

      await syncTicketsForOrders(forOrganiser('org-a', makeOrder()));

      expect(mockRemoveShiftsForLostTickets).not.toHaveBeenCalled();
    });

    it('passes the configured OAuth provider id, not the ticketing provider', async () => {
      setEnv('OAUTH_PROVIDER_ID', 'some-other-auth');
      previouslyHeld([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);

      await syncTicketsForOrders(forOrganiser('org-a', canceledOrder()));

      expect(mockRemoveShiftsForLostTickets.mock.calls[0][1]).toBe('some-other-auth');
    });
  });

  describe('failures', () => {
    // Unlike syncTickets, this does not catch: the caller decides what a failure means.
    it('rejects, and logs nothing itself, when saving the tickets fails', async () => {
      const error = new Error('insert failed');
      mockAddTickets.mockRejectedValue(error);

      await expect(syncTicketsForOrders(forOrganiser('org-a', makeOrder()))).rejects.toBe(error);

      expect(console.error).not.toHaveBeenCalled();
      expect(mockSaveHistory).not.toHaveBeenCalled();
    });

    it('rejects when removing the shifts fails', async () => {
      const error = new Error('delete failed');
      previouslyHeld([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
      mockRemoveShiftsForLostTickets.mockRejectedValue(error);

      await expect(syncTicketsForOrders(forOrganiser('org-a', canceledOrder()))).rejects.toBe(
        error
      );
    });

    it('rejects when the transaction itself fails', async () => {
      const error = new Error('could not begin transaction');
      mockInTransaction.mockRejectedValue(error);

      await expect(syncTicketsForOrders(forOrganiser('org-a', makeOrder()))).rejects.toBe(error);
    });
  });
});

// --- getOrderPositionTickets ---------------------------------------------------------

describe('getOrderPositionTickets', () => {
  const asOrder = (order: Record<string, unknown>) => order as unknown as PretixOrder;

  it.each([['n'], ['e']])('returns nothing for an order with status "%s"', (status) => {
    expect(getOrderPositionTickets(asOrder(makeOrder({ status })), 'org-a')).toEqual([]);
  });

  it('returns one entry per position, with normalised emails and a trimmed name', () => {
    const order = makeOrder({
      email: ' Buyer@Example.org ',
      positions: [
        { id: 1, item: 11, canceled: false, attendee_email: 'A@Example.org', attendee_name: ' A ' },
        { id: 2, item: 12, canceled: true, attendee_email: null, attendee_name: '  ' }
      ]
    });

    expect(getOrderPositionTickets(asOrder(order), 'org-a')).toEqual([
      {
        ticket: makeTicket('org-a', 'festival-2026', 11),
        attendeeEmail: 'a@example.org',
        attendeeName: 'A',
        customer: 'cust-1',
        orderEmail: 'buyer@example.org',
        canceled: false
      },
      {
        ticket: makeTicket('org-a', 'festival-2026', 12),
        attendeeEmail: null,
        attendeeName: undefined,
        customer: 'cust-1',
        orderEmail: 'buyer@example.org',
        canceled: true
      }
    ]);
  });

  it('marks every position of a canceled order as canceled', () => {
    const entries = getOrderPositionTickets(asOrder(canceledOrder()), 'org-a');
    expect(entries.map((entry) => entry.canceled)).toEqual([true]);
  });
});

// --- syncEventTicketHolders -------------------------------------------------------------

describe('syncEventTicketHolders', () => {
  const EVENT = { id: 'event-1', slug: 'festival-2026' };

  const ordersFor = (orders: unknown[]) =>
    mockGetOrders.mockResolvedValue({ data: orders, timestamp: '1900-01-01T00:00:00Z' });

  it('looks up the event’s slug at PRETIX_ORGANISER when the event has no requirements', async () => {
    setEnv('PRETIX_ORGANISER', 'org-a');
    ordersFor([]);

    await syncEventTicketHolders(EVENT);

    expect(mockGetOrganisers).not.toHaveBeenCalled();
    expect(mockGetOrders).toHaveBeenCalledTimes(1);
    expect(mockGetOrders).toHaveBeenCalledWith({ organiser: 'org-a', event: 'festival-2026' });
  });

  it('looks up the event’s slug at every organiser, ignoring those without it, when PRETIX_ORGANISER is unset', async () => {
    mockGetOrganisers.mockResolvedValue([
      { slug: 'org-a', name: 'A' },
      { slug: 'org-b', name: 'B' }
    ]);
    mockGetOrders.mockImplementation(async ({ organiser }) => {
      if (organiser === 'org-b') {
        throw new Error('Pretix request failed: 404 Not Found');
      }
      return { data: [makeOrder({ email: 'buyer@example.org' })] };
    });

    await expect(syncEventTicketHolders(EVENT)).resolves.toEqual({
      holders: [{ email: 'buyer@example.org', name: undefined }],
      canceledEmails: []
    });
  });

  it('fetches each required organiser and event once, and keeps only the required tickets', async () => {
    mockGetTicketRequirementsForEvent.mockResolvedValue([
      { provider: 'pretix', organiser: 'org-a', event: 'other', id: 11 },
      { provider: 'pretix', organiser: 'org-a', event: 'other', id: 13 }
    ]);
    ordersFor([
      makeOrder({
        event: 'other',
        positions: [
          { id: 1, item: 11, canceled: false, attendee_email: 'yes@example.org' },
          { id: 2, item: 12, canceled: false, attendee_email: 'no@example.org' }
        ]
      })
    ]);

    const { holders } = await syncEventTicketHolders(EVENT);

    expect(mockGetOrders).toHaveBeenCalledTimes(1);
    expect(mockGetOrders).toHaveBeenCalledWith({ organiser: 'org-a', event: 'other' });
    expect(holders).toEqual([{ email: 'yes@example.org', name: undefined }]);
  });

  it('throws a 404 when the event has requirements', async () => {
    mockGetTicketRequirementsForEvent.mockResolvedValue([
      { provider: 'pretix', organiser: 'org-a', event: 'gone', id: 11 }
    ]);
    mockGetOrders.mockRejectedValue(new Error('Pretix request failed: 404 Not Found'));

    await expect(syncEventTicketHolders(EVENT)).rejects.toThrow('404');
  });

  it('refreshes the fetched orders’ tickets', async () => {
    setEnv('PRETIX_ORGANISER', 'org-a');
    ordersFor([makeOrder()]);

    await syncEventTicketHolders(EVENT);

    expect(mockClearTicketsForOrders).toHaveBeenCalledWith(['org-a/festival-2026/ABC12'], client);
    expect(savedTickets()).toEqual([['cust-1', makeTicket('org-a', 'festival-2026', 11)]]);
  });

  it('uses the attendee email, then the order email, and reports those with only canceled tickets', async () => {
    setEnv('PRETIX_ORGANISER', 'org-a');
    ordersFor([
      makeOrder({
        code: 'A',
        email: 'buyer@example.org',
        positions: [
          { id: 1, item: 11, canceled: false, attendee_email: 'A@example.org', attendee_name: 'A' },
          { id: 2, item: 11, canceled: false }
        ]
      }),
      canceledOrder({ code: 'B', email: 'gone@example.org' }),
      canceledOrder({ code: 'C', email: 'buyer@example.org' })
    ]);

    await expect(syncEventTicketHolders(EVENT)).resolves.toEqual({
      holders: [
        { email: 'a@example.org', name: 'A' },
        { email: 'buyer@example.org', name: undefined }
      ],
      canceledEmails: ['gone@example.org']
    });
  });
});
