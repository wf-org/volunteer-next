import type { PoolClient } from 'pg';
import pool from '@/db';
import { ticketFromString, ticketToString } from '@/utils/ticket';
import {
  getTicketRequirementsForEvent,
  addTicketRequirementsToEvent,
  removeTicketRequirementsFromEvent,
  addTickets,
  saveTicketSyncHistory,
  getTicketsForUser,
  addEmailTickets,
  clearTicketsForOrders,
  userHasTicket,
  userHasEventTicketSql,
  removeShiftsForLostTickets
} from './ticketing-service';

// --- Mocks -----------------------------------------------------------------

jest.mock('@/db', () => ({
  __esModule: true,
  default: { query: jest.fn() }
}));

jest.mock('@/utils/ticket', () => ({ ticketFromString: jest.fn(), ticketToString: jest.fn() }));

const mockQuery = pool.query as unknown as jest.Mock;
const mockTicketFromString = ticketFromString as unknown as jest.Mock;
const mockTicketToString = ticketToString as unknown as jest.Mock;

// --- Helpers -----------------------------------------------------------------

const EVENT_ID = '3f2b8a52-9c1e-4d3b-8f7a-1a2b3c4d5e6f';

const normalise = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** Returns the SQL (whitespace-collapsed) and params of the most recent query call. */
const lastQuery = (query: jest.Mock = mockQuery) => {
  const calls = query.mock.calls;
  const [sql, params] = calls[calls.length - 1];
  return { sql: normalise(sql), params };
};

const makeClient = () => {
  const query = jest.fn().mockResolvedValue({ rows: [] });
  return { client: { query } as unknown as PoolClient, query };
};

/** Sets TICKETING_PROVIDER, or removes it. (Assigning undefined would store the string "undefined".) */
const setProvider = (value?: string) => {
  if (value === undefined) {
    delete process.env.TICKETING_PROVIDER;
  } else {
    process.env.TICKETING_PROVIDER = value;
  }
};
const setAuthProvider = (value?: string) => {
  if (value === undefined) {
    delete process.env.OAUTH_PROVIDER_ID;
  } else {
    process.env.OAUTH_PROVIDER_ID = value;
  }
};

const originalProvider = process.env.TICKETING_PROVIDER;
const originalAuthProvider = process.env.OAUTH_PROVIDER_ID;
const originalOrganiser = process.env.PRETIX_ORGANISER;

beforeEach(() => {
  jest.resetAllMocks();
  setProvider('pretix');
  setAuthProvider('pretix-auth');
  delete process.env.PRETIX_ORGANISER;
  mockQuery.mockResolvedValue({ rows: [] });
  // Parses "provider:organiser:event:id", the format used by these tests
  mockTicketFromString.mockImplementation((value: string): Ticket => {
    const [provider, organiser, event, id] = value.split(':');
    return { provider, organiser, event, id: Number(id) } as Ticket;
  });
  // The inverse of the parser above
  mockTicketToString.mockImplementation(
    (ticket: Ticket): string =>
      `${ticket.provider}:${ticket.organiser}:${ticket.event}:${ticket.id}`
  );
});

afterAll(() => {
  setProvider(originalProvider);
  setAuthProvider(originalAuthProvider);
  if (originalOrganiser === undefined) {
    delete process.env.PRETIX_ORGANISER;
  } else {
    process.env.PRETIX_ORGANISER = originalOrganiser;
  }
});

// --- getTicketRequirementsForEvent ------------------------------------------

describe('getTicketRequirementsForEvent', () => {
  it.each([[undefined], ['']])(
    'returns an empty array without querying when TICKETING_PROVIDER is %p',
    async (value) => {
      setProvider(value);
      await expect(getTicketRequirementsForEvent(EVENT_ID)).resolves.toEqual([]);
      expect(mockQuery).not.toHaveBeenCalled();
    }
  );

  it('queries the ticket requirements of the given event', async () => {
    await getTicketRequirementsForEvent(EVENT_ID);
    const { sql, params } = lastQuery();
    expect(sql).toContain('FROM ticket_requirement');
    expect(sql).toContain('WHERE "eventId" = $1');
    expect(params).toEqual([EVENT_ID]);
  });

  it('returns an empty array when the event has no ticket requirements', async () => {
    await expect(getTicketRequirementsForEvent(EVENT_ID)).resolves.toEqual([]);
    expect(mockTicketFromString).not.toHaveBeenCalled();
  });

  it('converts each row’s ticket string to a Ticket, in row order', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { eventId: EVENT_ID, ticket: 'pretix:org-a:festival-2026:11' },
        { eventId: EVENT_ID, ticket: 'pretix:org-b:meetup:31' }
      ]
    });

    const tickets = await getTicketRequirementsForEvent(EVENT_ID);

    expect(tickets).toEqual([
      { provider: 'pretix', organiser: 'org-a', event: 'festival-2026', id: 11 },
      { provider: 'pretix', organiser: 'org-b', event: 'meetup', id: 31 }
    ]);
    expect(mockTicketFromString).toHaveBeenCalledTimes(2);
    expect(mockTicketFromString).toHaveBeenCalledWith('pretix:org-a:festival-2026:11');
    expect(mockTicketFromString).toHaveBeenCalledWith('pretix:org-b:meetup:31');
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('connection lost'));
    await expect(getTicketRequirementsForEvent(EVENT_ID)).rejects.toThrow('connection lost');
  });

  it('propagates errors from parsing a malformed ticket string', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ eventId: EVENT_ID, ticket: 'garbage' }] });
    mockTicketFromString.mockImplementationOnce(() => {
      throw new Error('Invalid ticket string');
    });
    await expect(getTicketRequirementsForEvent(EVENT_ID)).rejects.toThrow('Invalid ticket string');
  });
});

// --- addTicketRequirementsToEvent --------------------------------------------

describe('addTicketRequirementsToEvent', () => {
  it.each([[undefined], ['']])('does nothing when TICKETING_PROVIDER is %p', async (value) => {
    setProvider(value);
    await addTicketRequirementsToEvent(EVENT_ID, ['t1']);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('does nothing when there are no tickets to add', async () => {
    await addTicketRequirementsToEvent(EVENT_ID, []);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('inserts a single ticket', async () => {
    await addTicketRequirementsToEvent(EVENT_ID, ['t1']);
    const { sql, params } = lastQuery();
    expect(sql).toContain('INSERT INTO "ticket_requirement" ("eventId", "ticket")');
    expect(sql).toContain('VALUES ($1, $2)');
    expect(params).toEqual([EVENT_ID, 't1']);
  });

  it('inserts several tickets in one statement, numbering the placeholders in pairs', async () => {
    await addTicketRequirementsToEvent(EVENT_ID, ['t1', 't2', 't3']);
    const { sql, params } = lastQuery();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(sql).toContain('VALUES ($1, $2), ($3, $4), ($5, $6)');
    expect(params).toEqual([EVENT_ID, 't1', EVENT_ID, 't2', EVENT_ID, 't3']);
  });

  it('ignores tickets that are already required by the event', async () => {
    await addTicketRequirementsToEvent(EVENT_ID, ['t1']);
    expect(lastQuery().sql).toContain('ON CONFLICT ("eventId", "ticket") DO NOTHING');
  });

  it('uses the pool when no client is given', async () => {
    await addTicketRequirementsToEvent(EVENT_ID, ['t1']);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('uses the provided client instead of the pool', async () => {
    const { client, query } = makeClient();
    await addTicketRequirementsToEvent(EVENT_ID, ['t1', 't2'], client);
    expect(query).toHaveBeenCalledTimes(1);
    expect(lastQuery(query).params).toEqual([EVENT_ID, 't1', EVENT_ID, 't2']);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('insert failed'));
    await expect(addTicketRequirementsToEvent(EVENT_ID, ['t1'])).rejects.toThrow('insert failed');
  });
});

// --- removeTicketRequirementsFromEvent ----------------------------------------

describe('removeTicketRequirementsFromEvent', () => {
  it.each([[undefined], ['']])('does nothing when TICKETING_PROVIDER is %p', async (value) => {
    setProvider(value);
    await removeTicketRequirementsFromEvent(EVENT_ID, ['t1']);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('does nothing when there are no tickets to remove', async () => {
    await removeTicketRequirementsFromEvent(EVENT_ID, []);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('deletes the given tickets for the given event only', async () => {
    await removeTicketRequirementsFromEvent(EVENT_ID, ['t1', 't2']);
    const { sql, params } = lastQuery();
    expect(sql).toBe(
      'DELETE FROM ticket_requirement WHERE "eventId" = $1 AND "ticket" = ANY($2::text[])'
    );
    expect(params).toEqual([EVENT_ID, ['t1', 't2']]);
  });

  it('removes any number of tickets with a single query', async () => {
    await removeTicketRequirementsFromEvent(EVENT_ID, ['t1', 't2', 't3', 't4']);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('uses the provided client instead of the pool', async () => {
    const { client, query } = makeClient();
    await removeTicketRequirementsFromEvent(EVENT_ID, ['t1'], client);
    expect(query).toHaveBeenCalledTimes(1);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('delete failed'));
    await expect(removeTicketRequirementsFromEvent(EVENT_ID, ['t1'])).rejects.toThrow(
      'delete failed'
    );
  });
});

// --- addTickets ------------------------------------------------------------------

const makeTicket = (organiser: string, event: string, id: number): OrderedTicket => ({
  provider: 'pretix',
  organiser,
  event,
  id,
  orderRef: `${organiser}/${event}/ABC12`
});

const volunteer = makeTicket('org-a', 'festival-2026', 11);
const dayPass = makeTicket('org-a', 'festival-2026', 12);
const meetup = makeTicket('org-b', 'meetup', 31);

// What ticketToString returns for the tickets above, in the format the mock uses
const VOLUNTEER = 'pretix:org-a:festival-2026:11';
const DAY_PASS = 'pretix:org-a:festival-2026:12';
const MEETUP = 'pretix:org-b:meetup:31';
const VOLUNTEER_ORDER = 'org-a/festival-2026/ABC12';
const DAY_PASS_ORDER = 'org-a/festival-2026/ABC12';
const MEETUP_ORDER = 'org-b/meetup/ABC12';

describe('addTickets', () => {
  it.each([[undefined], ['']])('does nothing when TICKETING_PROVIDER is %p', async (value) => {
    setProvider(value);
    await addTickets([['acc-1', volunteer]]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('does nothing when there are no accounts', async () => {
    await addTickets([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('inserts a single ticket for an account', async () => {
    await addTickets([['acc-1', volunteer]]);
    const { sql, params } = lastQuery();
    expect(sql).toContain(
      'INSERT INTO account_ticket ("accountId", "ticket", "orderRef", "canceledAt")'
    );
    expect(params).toEqual([['acc-1'], [VOLUNTEER], [VOLUNTEER_ORDER], false]);
  });

  it('inserts several tickets for one account in a single statement', async () => {
    await addTickets([
      ['acc-1', volunteer],
      ['acc-1', dayPass]
    ]);
    const { params } = lastQuery();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(params).toEqual([
      ['acc-1', 'acc-1'],
      [VOLUNTEER, DAY_PASS],
      [VOLUNTEER_ORDER, DAY_PASS_ORDER],
      false
    ]);
  });

  it('inserts tickets for several accounts in a single statement, keeping each ticket with its own account', async () => {
    await addTickets([
      ['acc-1', volunteer],
      ['acc-1', dayPass],
      ['acc-2', meetup]
    ]);
    const { params } = lastQuery();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(params).toEqual([
      ['acc-1', 'acc-1', 'acc-2'],
      [VOLUNTEER, DAY_PASS, MEETUP],
      [VOLUNTEER_ORDER, DAY_PASS_ORDER, MEETUP_ORDER],
      false
    ]);
  });

  it('drops repeated Account+Ticket pairs, as from two positions of one item', async () => {
    await addTickets([
      ['acc-1', volunteer],
      ['acc-1', volunteer],
      ['acc-1', dayPass]
    ]);
    const { params } = lastQuery();
    expect(params).toEqual([
      ['acc-1', 'acc-1'],
      [VOLUNTEER, DAY_PASS],
      [VOLUNTEER_ORDER, DAY_PASS_ORDER],
      false
    ]);
  });

  it('serialises every ticket with ticketToString', async () => {
    await addTickets([
      ['acc-1', volunteer],
      ['acc-1', dayPass],
      ['acc-2', meetup]
    ]);
    expect(mockTicketToString).toHaveBeenCalledTimes(3);
    expect(mockTicketToString).toHaveBeenCalledWith(volunteer);
    expect(mockTicketToString).toHaveBeenCalledWith(dayPass);
    expect(mockTicketToString).toHaveBeenCalledWith(meetup);
  });

  it('marks a held ticket that was saved as canceled as held again', async () => {
    await addTickets([['acc-1', volunteer]]);
    const { sql } = lastQuery();
    expect(sql).toContain('SELECT *, CASE WHEN $4::boolean THEN now() END');
    expect(sql).toContain(
      'ON CONFLICT ("accountId", "ticket", "orderRef") DO UPDATE SET "canceledAt" = NULL'
    );
  });

  it('saves canceled tickets with a canceledAt time, and leaves saved tickets alone', async () => {
    await addTickets([['acc-1', volunteer]], undefined, true);
    const { sql, params } = lastQuery();
    expect(params[3]).toBe(true);
    expect(sql).toContain('ON CONFLICT ("accountId", "ticket", "orderRef") DO NOTHING');
  });

  it('uses the pool when no client is given', async () => {
    await addTickets([['acc-1', volunteer]]);
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('uses the provided client instead of the pool', async () => {
    const { client, query } = makeClient();
    await addTickets([['acc-1', volunteer]], client);
    expect(query).toHaveBeenCalledTimes(1);
    expect(lastQuery(query).params).toEqual([['acc-1'], [VOLUNTEER], [VOLUNTEER_ORDER], false]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('insert failed'));
    await expect(addTickets([['acc-1', volunteer]])).rejects.toThrow('insert failed');
  });
});

// --- addEmailTickets ------------------------------------------------------------------

describe('addEmailTickets', () => {
  it.each([[undefined], ['']])('does nothing when TICKETING_PROVIDER is %p', async (value) => {
    setProvider(value);
    await addEmailTickets([['a@example.org', volunteer]]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('does nothing when there are no tickets', async () => {
    await addEmailTickets([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('inserts every ticket in a single statement, keeping each ticket with its own email', async () => {
    await addEmailTickets([
      ['a@example.org', volunteer],
      ['b@example.org', meetup]
    ]);
    const { sql, params } = lastQuery();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(sql).toContain('INSERT INTO email_ticket ("email", "ticket", "orderRef", "canceledAt")');
    expect(sql).toContain(
      'ON CONFLICT ("email", "ticket", "orderRef") DO UPDATE SET "canceledAt" = NULL'
    );
    expect(params).toEqual([
      ['a@example.org', 'b@example.org'],
      [VOLUNTEER, MEETUP],
      [VOLUNTEER_ORDER, MEETUP_ORDER],
      false
    ]);
  });

  it('saves canceled tickets with a canceledAt time, and leaves saved tickets alone', async () => {
    await addEmailTickets([['a@example.org', volunteer]], undefined, true);
    const { sql, params } = lastQuery();
    expect(params[3]).toBe(true);
    expect(sql).toContain('ON CONFLICT ("email", "ticket", "orderRef") DO NOTHING');
  });

  it('uses the provided client instead of the pool', async () => {
    const { client, query } = makeClient();
    await addEmailTickets([['a@example.org', volunteer]], client);
    expect(query).toHaveBeenCalledTimes(1);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

// --- clearTicketsForOrders ------------------------------------------------------------

describe('clearTicketsForOrders', () => {
  it.each([[undefined], ['']])(
    'returns nothing without querying when TICKETING_PROVIDER is %p',
    async (value) => {
      setProvider(value);
      await expect(clearTicketsForOrders([VOLUNTEER_ORDER])).resolves.toEqual({
        accounts: [],
        emails: []
      });
      expect(mockQuery).not.toHaveBeenCalled();
    }
  );

  it('returns nothing without querying when there are no orders', async () => {
    await expect(clearTicketsForOrders([])).resolves.toEqual({ accounts: [], emails: [] });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('deletes the orders’ tickets from both accounts and emails', async () => {
    const { client, query } = makeClient();
    await clearTicketsForOrders([VOLUNTEER_ORDER, MEETUP_ORDER], client);

    expect(query).toHaveBeenCalledTimes(2);
    const [accountSql, accountParams] = query.mock.calls[0];
    const [emailSql, emailParams] = query.mock.calls[1];
    expect(normalise(accountSql)).toContain(
      'DELETE FROM account_ticket WHERE "orderRef" = ANY($1::text[])'
    );
    expect(normalise(accountSql)).toContain('"canceledAt" IS NULL AS held');
    expect(normalise(emailSql)).toContain(
      'DELETE FROM email_ticket WHERE "orderRef" = ANY($1::text[])'
    );
    expect(accountParams).toEqual([[VOLUNTEER_ORDER, MEETUP_ORDER]]);
    expect(emailParams).toEqual([[VOLUNTEER_ORDER, MEETUP_ORDER]]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('returns the removed Holder+Ticket pairs that were held, not canceled', async () => {
    mockQuery
      .mockResolvedValueOnce({
        rows: [
          { holder: 'acc-1', ticket: VOLUNTEER, orderRef: VOLUNTEER_ORDER, held: true },
          { holder: 'acc-2', ticket: DAY_PASS, orderRef: DAY_PASS_ORDER, held: false }
        ]
      })
      .mockResolvedValueOnce({
        rows: [
          { holder: 'b@example.org', ticket: MEETUP, orderRef: MEETUP_ORDER, held: true },
          { holder: 'c@example.org', ticket: MEETUP, orderRef: MEETUP_ORDER, held: false }
        ]
      });

    await expect(clearTicketsForOrders([VOLUNTEER_ORDER, MEETUP_ORDER])).resolves.toEqual({
      accounts: [['acc-1', volunteer]],
      emails: [['b@example.org', meetup]]
    });
  });
});

// --- saveTicketSyncHistory ------------------------------------------------------

describe('saveTicketSyncHistory', () => {
  // Cast through unknown so these tests don't depend on the exact TicketSyncHistoryStatus type
  const status = (value: string) => value as unknown as TicketSyncHistoryStatus;

  it.each([[undefined], ['']])('does nothing when TICKETING_PROVIDER is %p', async (value) => {
    setProvider(value);
    await saveTicketSyncHistory('pretix', ['org'], status('success'), 'time');
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('inserts one row with the provider and status', async () => {
    await saveTicketSyncHistory('pretix', ['org'], status('success'), 'time');
    const { sql, params } = lastQuery();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(sql).toContain(
      'INSERT INTO ticket_sync_history ("provider", "organiser", "status", "createdAt")'
    );
    expect(sql).toContain('VALUES ($1, $2, $3, $4)');
    expect(params).toEqual(['pretix', 'org', 'success', 'time']);
  });

  it.each([['success'], ['failure'], ['partial']])(
    'records a "%s" status as given',
    async (value) => {
      await saveTicketSyncHistory('pretix', ['org'], status(value), 'time');
      expect(lastQuery().params).toEqual(['pretix', 'org', value, 'time']);
    }
  );

  it('uses the pool when no client is given', async () => {
    await saveTicketSyncHistory('pretix', ['org'], status('success'), 'time');
    expect(mockQuery).toHaveBeenCalledTimes(1);
  });

  it('uses the provided client instead of the pool', async () => {
    const { client, query } = makeClient();
    await saveTicketSyncHistory('pretix', ['org'], status('success'), 'time', client);
    expect(query).toHaveBeenCalledTimes(1);
    expect(lastQuery(query).params).toEqual(['pretix', 'org', 'success', 'time']);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('insert failed'));
    await expect(
      saveTicketSyncHistory('pretix', ['org'], status('success'), 'time')
    ).rejects.toThrow('insert failed');
  });
});

// --- getTicketsForUser -------------------------------------------------------------

describe('getTicketsForUser', () => {
  const USER_ID = 'user-1';

  it.each([[undefined], ['']])(
    'returns an empty array without querying when TICKETING_PROVIDER is %p',
    async (value) => {
      setProvider(value);
      await expect(getTicketsForUser(USER_ID)).resolves.toEqual([]);
      expect(mockQuery).not.toHaveBeenCalled();
    }
  );

  it('looks up the tickets of the user’s accounts', async () => {
    await getTicketsForUser(USER_ID);
    const { sql, params } = lastQuery();
    expect(sql).toContain('FROM account_ticket');
    expect(sql).toContain('JOIN account ON account_ticket."accountId" = account."accountId"');
    expect(sql).toContain('WHERE account."userId" = $1');
    expect(params).toEqual([USER_ID]);
  });

  it('includes the tickets held by the user’s email', async () => {
    await getTicketsForUser(USER_ID);
    const { sql } = lastQuery();
    expect(sql).toContain('FROM email_ticket et JOIN "user" u ON et.email = LOWER(TRIM(u.email))');
    expect(sql).toContain('WHERE u.id = $1');
  });

  it('leaves out canceled tickets', async () => {
    await getTicketsForUser(USER_ID);
    const { sql } = lastQuery();
    expect(sql).toContain('account_ticket."canceledAt" IS NULL');
    expect(sql).toContain('et."canceledAt" IS NULL');
  });

  it('returns an empty array when the user has no tickets', async () => {
    await expect(getTicketsForUser(USER_ID)).resolves.toEqual([]);
    expect(mockTicketFromString).not.toHaveBeenCalled();
  });

  it('converts each row’s ticket string to a Ticket, in row order', async () => {
    mockQuery.mockResolvedValueOnce({
      rows: [
        { ticket: VOLUNTEER, orderRef: VOLUNTEER_ORDER },
        { ticket: MEETUP, orderRef: MEETUP_ORDER }
      ]
    });

    const tickets = await getTicketsForUser(USER_ID);

    expect(tickets).toEqual([volunteer, meetup]);
    expect(mockTicketFromString).toHaveBeenCalledTimes(2);
    expect(mockTicketFromString).toHaveBeenCalledWith(VOLUNTEER);
    expect(mockTicketFromString).toHaveBeenCalledWith(MEETUP);
  });

  it('propagates database errors', async () => {
    mockQuery.mockRejectedValueOnce(new Error('connection lost'));
    await expect(getTicketsForUser(USER_ID)).rejects.toThrow('connection lost');
  });

  it('propagates errors from parsing a malformed ticket string', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [{ ticket: 'garbage' }] });
    mockTicketFromString.mockImplementationOnce(() => {
      throw new Error('Invalid ticket string');
    });
    await expect(getTicketsForUser(USER_ID)).rejects.toThrow('Invalid ticket string');
  });
});

// --- userHasTicket -------------------------------------------------------------

describe('userHasTicket', () => {
  const USER_ID = 'user-1';

  /** The pool's next query returns this value for the "hasTicket" column. */
  const mockHasTicket = (hasTicket: boolean) =>
    mockQuery.mockResolvedValueOnce({ rows: [{ hasTicket }] });

  it.each([{ provider: undefined }, { provider: '' }, { provider: 'eventbrite' }])(
    'returns true without querying when TICKETING_PROVIDER is $provider',
    async ({ provider }) => {
      setProvider(provider);

      await expect(userHasTicket(USER_ID, EVENT_ID)).resolves.toBe(true);

      expect(mockQuery).not.toHaveBeenCalled();
    }
  );

  describe('when ticketing is enabled', () => {
    it('asks the database once', async () => {
      mockHasTicket(true);

      await userHasTicket(USER_ID, EVENT_ID);

      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('passes the user id, the event id and PRETIX_ORGANISER as the query parameters, in that order', async () => {
      process.env.PRETIX_ORGANISER = 'org-a';
      mockHasTicket(true);

      await userHasTicket(USER_ID, EVENT_ID);

      expect(lastQuery().params).toEqual([USER_ID, EVENT_ID, 'org-a']);
    });

    it.each([{ organiser: undefined }, { organiser: '' }, { organiser: '  ' }])(
      'passes a null organiser when PRETIX_ORGANISER is $organiser',
      async ({ organiser }) => {
        if (organiser === undefined) {
          delete process.env.PRETIX_ORGANISER;
        } else {
          process.env.PRETIX_ORGANISER = organiser;
        }
        mockHasTicket(true);

        await userHasTicket(USER_ID, EVENT_ID);

        expect(lastQuery().params[2]).toBeNull();
      }
    );

    it('checks the tickets held by the user against the event', async () => {
      mockHasTicket(true);

      await userHasTicket(USER_ID, EVENT_ID);

      const { sql } = lastQuery();
      expect(sql).toContain('JOIN account_ticket atk ON atk."accountId" = acc."accountId"');
      expect(sql).toContain('JOIN email_ticket et ON et.email = LOWER(TRIM(u.email))');
      expect(sql).toContain('ut ON ut."userId" = $1');
      expect(sql).toContain('WHERE ev.id = $2');
      expect(sql).toContain('WHERE atk."canceledAt" IS NULL');
      expect(sql).toContain('WHERE et."canceledAt" IS NULL');
      expect(sql).toContain('AS "hasTicket"');
    });

    it('accepts only required tickets when the event has requirements, and otherwise any ticket for the Pretix event with the same slug', async () => {
      mockHasTicket(true);

      await userHasTicket(USER_ID, EVENT_ID);

      const { sql } = lastQuery();
      expect(sql).toContain('WHERE req."eventId" = ev.id AND req.ticket = ut.ticket');
      expect(sql).toContain("ELSE split_part(ut.ticket, '/', 3) = ev.slug");
      expect(sql).toContain("($3::text IS NULL OR split_part(ut.ticket, '/', 2) = $3::text)");
    });

    it.each([{ hasTicket: true }, { hasTicket: false }])(
      'returns $hasTicket when the database says $hasTicket',
      async ({ hasTicket }) => {
        mockHasTicket(hasTicket);

        await expect(userHasTicket(USER_ID, EVENT_ID)).resolves.toBe(hasTicket);
      }
    );

    it('uses the value of the hasTicket column, not the number of rows returned', async () => {
      mockQuery.mockResolvedValueOnce({ rows: [{ hasTicket: false }], rowCount: 1 });

      await expect(userHasTicket(USER_ID, EVENT_ID)).resolves.toBe(false);
    });

    it('propagates database errors', async () => {
      mockQuery.mockRejectedValueOnce(new Error('connection lost'));

      await expect(userHasTicket(USER_ID, EVENT_ID)).rejects.toThrow('connection lost');
    });
  });
});

describe('userHasEventTicketSql', () => {
  it('checks held tickets by default', () => {
    const sql = normalise(userHasEventTicketSql('u.id', '$1', '$2'));
    expect(sql).toMatch(/^EXISTS \(/);
    expect(sql).toContain('ut ON ut."userId" = u.id');
    expect(sql).toContain('WHERE ev.id = $1');
    expect(sql).toContain("($2::text IS NULL OR split_part(ut.ticket, '/', 2) = $2::text)");
    expect(sql).toContain('"canceledAt" IS NULL');
    expect(sql).not.toContain('IS NOT NULL');
  });

  it('checks canceled tickets when asked', () => {
    const sql = normalise(userHasEventTicketSql('u.id', '$1', '$2', true));
    expect(sql).toContain('WHERE atk."canceledAt" IS NOT NULL');
    expect(sql).toContain('WHERE et."canceledAt" IS NOT NULL');
  });
});

describe('removeShiftsForLostTickets', () => {
  it.each([{ provider: undefined }, { provider: '' }, { provider: 'eventbrite' }])(
    'returns an empty array without querying when TICKETING_PROVIDER is $provider',
    async ({ provider }) => {
      setProvider(provider);

      await expect(removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix')).resolves.toEqual(
        []
      );

      expect(mockQuery).not.toHaveBeenCalled();
    }
  );

  it('returns an empty array without querying when nothing was canceled', async () => {
    await expect(removeShiftsForLostTickets([], 'pretix')).resolves.toEqual([]);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  describe('the query', () => {
    it('removes the shifts in a single statement', async () => {
      await removeShiftsForLostTickets(
        [
          ['acc-1', volunteer],
          ['acc-1', dayPass],
          ['acc-2', meetup]
        ],
        'pretix'
      );

      expect(mockQuery).toHaveBeenCalledTimes(1);
      expect(lastQuery().sql).toContain('DELETE FROM shift_volunteer sv');
    });

    it('passes the account ids and ticket strings as parallel arrays, then the provider and PRETIX_ORGANISER', async () => {
      process.env.PRETIX_ORGANISER = 'org-a';
      await removeShiftsForLostTickets(
        [
          ['acc-1', volunteer],
          ['acc-1', dayPass],
          ['acc-2', meetup]
        ],
        'pretix'
      );

      expect(lastQuery().params).toEqual([
        ['acc-1', 'acc-1', 'acc-2'],
        [VOLUNTEER, DAY_PASS, MEETUP],
        'pretix',
        'org-a',
        [],
        []
      ]);
    });

    it('passes tickets lost by email as parallel arrays after the organiser', async () => {
      await removeShiftsForLostTickets([], 'pretix', undefined, [
        ['a@example.org', volunteer],
        ['b@example.org', meetup]
      ]);

      const { sql, params } = lastQuery();
      expect(params).toEqual([
        [],
        [],
        'pretix',
        null,
        ['a@example.org', 'b@example.org'],
        [VOLUNTEER, MEETUP]
      ]);
      expect(sql).toContain('FROM unnest($5::text[], $6::text[]) AS ce(email, ticket)');
      expect(sql).toContain('JOIN "user" u ON LOWER(TRIM(u.email)) = ce.email');
    });

    it('serialises every canceled ticket with ticketToString, and does not send the order references', async () => {
      await removeShiftsForLostTickets(
        [
          ['acc-1', volunteer],
          ['acc-2', meetup]
        ],
        'pretix'
      );

      expect(mockTicketToString).toHaveBeenCalledTimes(2);
      expect(mockTicketToString).toHaveBeenCalledWith(volunteer);
      expect(mockTicketToString).toHaveBeenCalledWith(meetup);
      expect(lastQuery().params).toHaveLength(6);
      expect(JSON.stringify(lastQuery().params)).not.toContain(VOLUNTEER_ORDER);
    });

    it('passes the provider it was given, not a fixed one', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'some-other-provider');

      expect(lastQuery().params[2]).toBe('some-other-provider');
    });

    it('only considers accounts from the given provider', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix');

      expect(lastQuery().sql).toContain(
        'JOIN account acc ON acc."accountId" = c."accountId" AND acc."providerId" = $3'
      );
    });

    it('starts from the canceled tickets, so only their users and the events they gave access to are affected', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix');

      const { sql } = lastQuery();
      expect(sql).toContain('FROM unnest($1::text[], $2::text[]) AS c("accountId", ticket)');
      expect(sql).toContain('JOIN event e ON');
      expect(sql).toContain('WHERE req."eventId" = e.id AND req.ticket = c.ticket');
      expect(sql).toContain("ELSE split_part(c.ticket, '/', 3) = e.slug");
      expect(sql).toContain('DELETE FROM shift_volunteer sv USING affected a, shift s, team t');
      expect(sql).toContain('AND t."eventId" = a."eventId"');
    });

    it('keeps the signups of anyone who still holds a ticket that meets one of the event’s requirements', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix');

      const { sql } = lastQuery();
      expect(sql).toContain('AND NOT EXISTS (');
      expect(sql).toContain('JOIN held h ON h."userId" = a."userId"');
      expect(sql).toContain('JOIN email_ticket et ON et.email = LOWER(TRIM(u.email))');
      expect(sql).toContain('WHERE et."canceledAt" IS NULL');
      expect(sql).toContain('WHERE e2.id = a."eventId"');
      expect(sql).toContain('WHERE req."eventId" = e2.id AND req.ticket = h.ticket');
    });

    it('returns the removed signups', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix');

      expect(lastQuery().sql).toContain(
        'RETURNING sv.user_id AS "userId", sv.shift_id AS "shiftId", a."eventId"'
      );
    });
  });

  describe('the result', () => {
    it('returns the rows the database returned', async () => {
      const removed = [
        { userId: 'user-1', shiftId: 'shift-1', eventId: EVENT_ID },
        { userId: 'user-1', shiftId: 'shift-2', eventId: EVENT_ID }
      ];
      mockQuery.mockResolvedValueOnce({ rows: removed });

      await expect(removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix')).resolves.toEqual(
        removed
      );
    });

    it('returns an empty array when no signups were removed', async () => {
      await expect(removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix')).resolves.toEqual(
        []
      );
    });
  });

  describe('where it runs', () => {
    it('uses the pool when no client is given', async () => {
      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix');

      expect(mockQuery).toHaveBeenCalledTimes(1);
    });

    it('uses the provided client instead of the pool, so it sees the transaction’s uncommitted changes', async () => {
      const { client, query } = makeClient();

      await removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix', client);

      expect(query).toHaveBeenCalledTimes(1);
      expect(lastQuery(query).params).toEqual([['acc-1'], [VOLUNTEER], 'pretix', null, [], []]);
      expect(mockQuery).not.toHaveBeenCalled();
    });

    it('propagates database errors', async () => {
      mockQuery.mockRejectedValueOnce(new Error('delete failed'));

      await expect(removeShiftsForLostTickets([['acc-1', volunteer]], 'pretix')).rejects.toThrow(
        'delete failed'
      );
    });
  });
});
