/**
 * @jest-environment node
 *
 * Runs the SQL of removeShiftsForLostTickets and userHasTicket against a real Postgres, because a mocked
 * pool can't tell whether the query does the right thing.
 *
 * Set TEST_DATABASE_URL to a connection string for a scratch database to run these.
 * Without it, the whole file is skipped.
 *
 * Nothing is written to the database's real tables: the tables are TEMP tables, which take
 * priority over any real ones with the same names for this connection and disappear when it
 * closes, and every test runs in a transaction that is rolled back.
 */

import pool from '@/db';
import { Client } from 'pg';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { ticketToString } from '@/utils/ticket';
import {
  addEmailTickets,
  addTickets,
  clearTicketsForOrders,
  defaultTicketOrganiser,
  removeShiftsForLostTickets,
  userHasEventTicketSql,
  userHasTicket
} from './ticketing-service';

// ticketing-service imports the app's pool; these tests send its queries to their own client
jest.mock('@/db', () => ({ __esModule: true, default: { query: jest.fn() } }));

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const describeWithDb = TEST_DATABASE_URL ? describe : describe.skip;

describeWithDb('ticket requirements (real Postgres)', () => {
  let client: Client;
  const originalProvider = process.env.TICKETING_PROVIDER;
  const originalAuthProvider = process.env.OAUTH_PROVIDER_ID;
  const originalOrganiser = process.env.PRETIX_ORGANISER;

  beforeAll(async () => {
    process.env.TICKETING_PROVIDER = 'pretix';
    process.env.OAUTH_PROVIDER_ID = 'pretix-auth';
    client = new Client({ connectionString: TEST_DATABASE_URL, connectionTimeoutMillis: 3000 });
    await client.connect();
    (pool.query as jest.Mock).mockImplementation((...args: Parameters<Client['query']>) =>
      client.query(...args)
    );
    // Only the columns the queries touch, with the same names and types as the real tables
    await client.query(`
      CREATE TEMP TABLE event (id uuid PRIMARY KEY, slug text NOT NULL);
      CREATE TEMP TABLE "user" (id text PRIMARY KEY, email text NOT NULL);
      CREATE TEMP TABLE email_ticket (
        email text NOT NULL,
        ticket text NOT NULL,
        "orderRef" text NOT NULL,
        "canceledAt" timestamptz,
        PRIMARY KEY (email, ticket, "orderRef")
      );
      CREATE TEMP TABLE team (id uuid PRIMARY KEY, "eventId" uuid NOT NULL);
      CREATE TEMP TABLE shift (id uuid PRIMARY KEY, "teamId" uuid NOT NULL);
      CREATE TEMP TABLE shift_volunteer (
        shift_id uuid NOT NULL,
        user_id text NOT NULL,
        UNIQUE (shift_id, user_id)
      );
      CREATE TEMP TABLE account (
        id text PRIMARY KEY,
        "accountId" text NOT NULL,
        "providerId" text NOT NULL,
        "userId" text NOT NULL
      );
      CREATE TEMP TABLE account_ticket (
        "accountId" text NOT NULL,
        ticket text NOT NULL,
        "orderRef" text NOT NULL,
        "canceledAt" timestamptz,
        PRIMARY KEY ("accountId", ticket, "orderRef")
      );
      CREATE TEMP TABLE ticket_requirement (
        "eventId" uuid NOT NULL,
        ticket text NOT NULL,
        PRIMARY KEY ("eventId", ticket)
      );
    `);
  });

  afterAll(async () => {
    await client.end();
    if (originalProvider === undefined) {
      delete process.env.TICKETING_PROVIDER;
    } else {
      process.env.TICKETING_PROVIDER = originalProvider;
    }
    if (originalAuthProvider === undefined) {
      delete process.env.OAUTH_PROVIDER_ID;
    } else {
      process.env.OAUTH_PROVIDER_ID = originalAuthProvider;
    }
    if (originalOrganiser === undefined) {
      delete process.env.PRETIX_ORGANISER;
    } else {
      process.env.PRETIX_ORGANISER = originalOrganiser;
    }
  });

  beforeEach(async () => {
    delete process.env.PRETIX_ORGANISER;
    await client.query('BEGIN');
  });

  afterEach(async () => {
    await client.query('ROLLBACK');
  });

  // --- Fixtures ------------------------------------------------------------------

  const newId = () => randomUUID();

  /** Adds an event with the slug. Returns the event's id. */
  const addEvent = async (slug: string) => {
    const eventId = newId();
    await client.query('INSERT INTO event (id, slug) VALUES ($1, $2)', [eventId, slug]);
    return eventId;
  };

  /**
   * Adds a shift, on a team of its own, to the event. Returns the shift's id.
   * Creates the event if it doesn't exist, with a slug no ticket's event matches.
   */
  const addShift = async (eventId: string) => {
    await client.query('INSERT INTO event (id, slug) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [
      eventId,
      `unrelated-${eventId}`
    ]);
    const teamId = newId();
    const shiftId = newId();
    await client.query('INSERT INTO team (id, "eventId") VALUES ($1, $2)', [teamId, eventId]);
    await client.query('INSERT INTO shift (id, "teamId") VALUES ($1, $2)', [shiftId, teamId]);
    return shiftId;
  };

  const signUp = (userId: string, shiftId: string) =>
    client.query('INSERT INTO shift_volunteer (shift_id, user_id) VALUES ($1, $2)', [
      shiftId,
      userId
    ]);

  const linkAccount = (userId: string, accountId: string, providerId = 'pretix') =>
    client.query(
      'INSERT INTO account (id, "accountId", "providerId", "userId") VALUES ($1, $2, $3, $4)',
      [newId(), accountId, providerId, userId]
    );

  /** The account holds the ticket, as of the sync that produced the order. */
  const holdTicket = (accountId: string, ticket: OrderedTicket) =>
    client.query(
      'INSERT INTO account_ticket ("accountId", ticket, "orderRef") VALUES ($1, $2, $3)',
      [accountId, ticketToString(ticket), ticket.orderRef]
    );

  const addUser = (userId: string, email: string) =>
    client.query('INSERT INTO "user" (id, email) VALUES ($1, $2)', [userId, email]);

  /** The attendee email holds the ticket. Emails are stored normalised. */
  const holdTicketByEmail = (email: string, ticket: OrderedTicket) =>
    client.query('INSERT INTO email_ticket (email, ticket, "orderRef") VALUES ($1, $2, $3)', [
      email,
      ticketToString(ticket),
      ticket.orderRef
    ]);

  const requireTicket = (eventId: string, ticket: OrderedTicket) =>
    client.query('INSERT INTO ticket_requirement ("eventId", ticket) VALUES ($1, $2)', [
      eventId,
      ticketToString(ticket)
    ]);

  const makeTicket = (
    id: number,
    orderCode = 'O1',
    event = 'festival-2026',
    organiser = 'org-a'
  ): OrderedTicket => ({
    provider: 'pretix',
    organiser,
    event,
    id,
    orderRef: `${organiser}/${event}/${orderCode}`
  });

  /** The shift ids that the user is signed up for, in a stable order. */
  const signupsOf = async (userId: string) => {
    const res = await client.query('SELECT shift_id FROM shift_volunteer WHERE user_id = $1', [
      userId
    ]);
    return res.rows.map((row) => row.shift_id as string).sort();
  };

  /**
   * Runs the function on the test's connection, the way syncTickets runs it: after the
   * canceled tickets have been removed from account_ticket and the paid ones added, which
   * is why the tests set up the account_ticket rows as they are *after* the sync.
   */
  const run = (
    canceled: [AccountId, OrderedTicket][],
    provider = 'pretix',
    canceledByEmail: [string, OrderedTicket][] = []
  ) =>
    removeShiftsForLostTickets(
      canceled,
      provider,
      client as unknown as PoolClient,
      canceledByEmail
    );

  // --- Tests -----------------------------------------------------------------------

  describe('a volunteer who has lost the only ticket an event requires', () => {
    it('loses their signups for every shift of that event', async () => {
      const event = newId();
      const shiftA = await addShift(event);
      const shiftB = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shiftA);
      await signUp('user-1', shiftB);

      await run([['cust-1', ticket]]);

      expect(await signupsOf('user-1')).toEqual([]);
    });

    it('returns the signups that were removed', async () => {
      const event = newId();
      const shiftA = await addShift(event);
      const shiftB = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shiftA);
      await signUp('user-1', shiftB);

      const removed = await run([['cust-1', ticket]]);

      const byShift = (a: { shiftId: string }, b: { shiftId: string }) =>
        a.shiftId.localeCompare(b.shiftId);
      expect([...removed].sort(byShift)).toEqual(
        [
          { userId: 'user-1', shiftId: shiftA, eventId: event },
          { userId: 'user-1', shiftId: shiftB, eventId: event }
        ].sort(byShift)
      );
    });

    it('returns nothing when there was nothing to remove', async () => {
      const event = newId();
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');

      await expect(run([['cust-1', ticket]])).resolves.toEqual([]);
    });
  });

  describe('a volunteer who still holds a ticket that meets a requirement', () => {
    it('keeps their signups when another ticket also meets the event’s requirements', async () => {
      const event = newId();
      const shift = await addShift(event);
      const canceled = makeTicket(11);
      const other = makeTicket(12);
      await requireTicket(event, canceled);
      await requireTicket(event, other);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', other);
      await signUp('user-1', shift);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('keeps their signups when a replacement order holds the same ticket', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11, 'O1');
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(11, 'O2'));
      await signUp('user-1', shift);

      await run([['cust-1', ticket]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('keeps their signups when another of the user’s accounts holds a qualifying ticket', async () => {
      const event = newId();
      const shift = await addShift(event);
      const canceled = makeTicket(11);
      const other = makeTicket(12);
      await requireTicket(event, canceled);
      await requireTicket(event, other);
      await linkAccount('user-1', 'cust-1');
      await linkAccount('user-1', 'cust-2');
      await holdTicket('cust-2', other);
      await signUp('user-1', shift);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('does not count a ticket that no requirement of the event lists', async () => {
      const event = newId();
      const shift = await addShift(event);
      const canceled = makeTicket(11);
      await requireTicket(event, canceled);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(99));
      await signUp('user-1', shift);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([]);
    });
  });

  describe('which signups are left alone', () => {
    it('leaves other events that did not require the canceled ticket', async () => {
      const eventWithRequirement = newId();
      const otherEvent = newId();
      const shiftHere = await addShift(eventWithRequirement);
      const shiftElsewhere = await addShift(otherEvent);
      const canceled = makeTicket(11);
      await requireTicket(eventWithRequirement, canceled);
      // The other event requires a ticket the volunteer doesn't hold, but it isn't affected
      await requireTicket(otherEvent, makeTicket(77));
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shiftHere);
      await signUp('user-1', shiftElsewhere);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([shiftElsewhere]);
    });

    it('leaves events that have no ticket requirements at all', async () => {
      const event = newId();
      const shift = await addShift(event);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      await run([['cust-1', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('leaves volunteers whose tickets were not canceled, even if they have none', async () => {
      const event = newId();
      const shift = await addShift(event);
      const canceled = makeTicket(11);
      await requireTicket(event, canceled);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);
      // Signed up without any linked ticket, for example before the requirement was added
      await signUp('user-2', shift);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([]);
      expect(await signupsOf('user-2')).toEqual([shift]);
    });

    it('leaves the other volunteers on the same shift', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await linkAccount('user-2', 'cust-2');
      await holdTicket('cust-2', ticket);
      await signUp('user-1', shift);
      await signUp('user-2', shift);

      await run([['cust-1', ticket]]);

      expect(await signupsOf('user-1')).toEqual([]);
      expect(await signupsOf('user-2')).toEqual([shift]);
    });

    it('does nothing when the canceled account is not linked to a user', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      await expect(run([['unknown-account', ticket]])).resolves.toEqual([]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });
  });

  describe('a ticket that several events require', () => {
    it('removes the signups for each event where no qualifying ticket remains, and keeps the rest', async () => {
      const eventLost = newId();
      const eventKept = newId();
      const shiftLost = await addShift(eventLost);
      const shiftKept = await addShift(eventKept);
      const canceled = makeTicket(11);
      const alternative = makeTicket(15);
      await requireTicket(eventLost, canceled);
      await requireTicket(eventKept, canceled);
      await requireTicket(eventKept, alternative);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', alternative);
      await signUp('user-1', shiftLost);
      await signUp('user-1', shiftKept);

      await run([['cust-1', canceled]]);

      expect(await signupsOf('user-1')).toEqual([shiftKept]);
    });
  });

  describe('several canceled tickets at once', () => {
    it('handles several volunteers, removing only those who have lost access', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11);
      const alternative = makeTicket(12);
      await requireTicket(event, ticket);
      await requireTicket(event, alternative);
      await linkAccount('user-1', 'cust-1');
      await linkAccount('user-2', 'cust-2');
      await holdTicket('cust-2', alternative);
      await signUp('user-1', shift);
      await signUp('user-2', shift);

      await run([
        ['cust-1', ticket],
        ['cust-2', ticket]
      ]);

      expect(await signupsOf('user-1')).toEqual([]);
      expect(await signupsOf('user-2')).toEqual([shift]);
    });

    it('removes each signup once when the same pair is canceled through several orders', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      const removed = await run([
        ['cust-1', makeTicket(11, 'O1')],
        ['cust-1', makeTicket(11, 'O2')],
        ['cust-1', makeTicket(11, 'O1')]
      ]);

      expect(removed).toEqual([{ userId: 'user-1', shiftId: shift, eventId: event }]);
    });
  });

  describe('accounts from other providers', () => {
    it('does not treat an account from another provider with the same id as the canceled one', async () => {
      const event = newId();
      const shift = await addShift(event);
      const ticket = makeTicket(11);
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1', 'pretix');
      await linkAccount('user-2', 'cust-1', 'github');
      await signUp('user-1', shift);
      await signUp('user-2', shift);

      await run([['cust-1', ticket]], 'pretix');

      expect(await signupsOf('user-1')).toEqual([]);
      expect(await signupsOf('user-2')).toEqual([shift]);
    });
  });
  describe('an event with no ticket requirements', () => {
    it('removes signups when the volunteer loses their only ticket for the Pretix event with the same slug', async () => {
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      await run([['cust-1', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([]);
    });

    it('keeps signups while the volunteer holds any other ticket type for that Pretix event', async () => {
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(99));
      await signUp('user-1', shift);

      await run([['cust-1', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it("leaves events whose slug is not the canceled ticket's Pretix event", async () => {
      const event = await addEvent('other-festival');
      const shift = await addShift(event);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      await run([['cust-1', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('only counts tickets from PRETIX_ORGANISER when it is set', async () => {
      process.env.PRETIX_ORGANISER = 'org-b';
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await linkAccount('user-1', 'cust-1');
      await signUp('user-1', shift);

      // org-a's ticket never gave access, so losing it changes nothing
      await run([['cust-1', makeTicket(11, 'O1', 'festival-2026', 'org-a')]]);
      expect(await signupsOf('user-1')).toEqual([shift]);

      await run([['cust-1', makeTicket(11, 'O1', 'festival-2026', 'org-b')]]);
      expect(await signupsOf('user-1')).toEqual([]);
    });
  });

  describe('userHasTicket', () => {
    it('is false when the user holds no ticket for the event', async () => {
      const event = await addEvent('festival-2026');
      await linkAccount('user-1', 'cust-1');

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);
    });

    it('accepts any ticket type for the Pretix event with the same slug when the event has no requirements', async () => {
      const event = await addEvent('festival-2026');
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(42));

      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
    });

    it('does not accept a ticket for a Pretix event with a different slug', async () => {
      const event = await addEvent('other-festival');
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(42));

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);
    });

    it('only accepts tickets from PRETIX_ORGANISER when it is set', async () => {
      process.env.PRETIX_ORGANISER = 'org-b';
      const event = await addEvent('festival-2026');
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(42, 'O1', 'festival-2026', 'org-a'));

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);

      await holdTicket('cust-1', makeTicket(42, 'O2', 'festival-2026', 'org-b'));
      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
    });

    it('accepts only the required tickets when the event has requirements', async () => {
      const event = await addEvent('festival-2026');
      await requireTicket(event, makeTicket(11));
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(42));

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);

      await holdTicket('cust-1', makeTicket(11));
      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
    });

    it('accepts a required ticket for a differently named Pretix event', async () => {
      const event = await addEvent('festival-2026');
      const ticket = makeTicket(5, 'O1', 'pre-sale');
      await requireTicket(event, ticket);
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', ticket);

      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
    });
  });
  describe('tickets held by attendee email', () => {
    it('counts for the user with that email, whatever its case', async () => {
      const event = await addEvent('festival-2026');
      await addUser('user-1', 'Person@Example.org');
      await holdTicketByEmail('person@example.org', makeTicket(42));

      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
    });

    it('does not count for other users', async () => {
      const event = await addEvent('festival-2026');
      await addUser('user-1', 'person@example.org');
      await holdTicketByEmail('someone-else@example.org', makeTicket(42));

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);
    });

    it('removes signups when the attendee loses their only ticket', async () => {
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await addUser('user-1', 'person@example.org');
      await signUp('user-1', shift);

      const removed = await run([], 'pretix', [['person@example.org', makeTicket(11)]]);

      expect(removed).toEqual([{ userId: 'user-1', shiftId: shift, eventId: event }]);
      expect(await signupsOf('user-1')).toEqual([]);
    });

    it('keeps signups when the attendee still holds a ticket through their account', async () => {
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await addUser('user-1', 'person@example.org');
      await linkAccount('user-1', 'cust-1');
      await holdTicket('cust-1', makeTicket(12));
      await signUp('user-1', shift);

      await run([], 'pretix', [['person@example.org', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });

    it('keeps signups when the customer still holds a ticket by attendee email', async () => {
      const event = await addEvent('festival-2026');
      const shift = await addShift(event);
      await addUser('user-1', 'person@example.org');
      await linkAccount('user-1', 'cust-1');
      await holdTicketByEmail('person@example.org', makeTicket(12));
      await signUp('user-1', shift);

      await run([['cust-1', makeTicket(11)]]);

      expect(await signupsOf('user-1')).toEqual([shift]);
    });
  });

  describe('clearTicketsForOrders', () => {
    it('removes and returns only the given orders’ tickets, from accounts and emails', async () => {
      const kept = makeTicket(11, 'KEEP');
      await holdTicket('cust-1', makeTicket(11, 'O1'));
      await holdTicket('cust-1', kept);
      await holdTicketByEmail('a@example.org', makeTicket(12, 'O1'));

      const removed = await clearTicketsForOrders(
        ['org-a/festival-2026/O1'],
        client as unknown as PoolClient
      );

      expect(removed).toEqual({
        accounts: [['cust-1', makeTicket(11, 'O1')]],
        emails: [['a@example.org', makeTicket(12, 'O1')]]
      });
      const left = await client.query('SELECT "orderRef" FROM account_ticket');
      expect(left.rows).toEqual([{ orderRef: kept.orderRef }]);
      const leftByEmail = await client.query('SELECT 1 FROM email_ticket');
      expect(leftByEmail.rows).toEqual([]);
    });
  });

  describe('canceled tickets', () => {
    const asPool = () => client as unknown as PoolClient;

    it('do not count as held, and are left out of what clearTicketsForOrders returns', async () => {
      const event = await addEvent('festival-2026');
      await addUser('user-1', 'person@example.org');
      await linkAccount('user-1', 'cust-1');
      await addTickets([['cust-1', makeTicket(11)]], asPool(), true);
      await addEmailTickets([['person@example.org', makeTicket(12)]], asPool(), true);

      await expect(userHasTicket('user-1', event)).resolves.toBe(false);
      await expect(clearTicketsForOrders(['org-a/festival-2026/O1'], asPool())).resolves.toEqual({
        accounts: [],
        emails: []
      });
    });

    it('a held ticket saved again as canceled stays held, and a canceled one saved as held is held again', async () => {
      const event = await addEvent('festival-2026');
      await linkAccount('user-1', 'cust-1');

      await addTickets([['cust-1', makeTicket(11)]], asPool());
      await addTickets([['cust-1', makeTicket(11)]], asPool(), true);
      await expect(userHasTicket('user-1', event)).resolves.toBe(true);

      await addTickets([['cust-1', makeTicket(12, 'O2')]], asPool(), true);
      await addTickets([['cust-1', makeTicket(12, 'O2')]], asPool());
      const res = await client.query(
        'SELECT "orderRef", "canceledAt" IS NULL AS held FROM account_ticket ORDER BY "orderRef"'
      );
      expect(res.rows).toEqual([
        { orderRef: 'org-a/festival-2026/O1', held: true },
        { orderRef: 'org-a/festival-2026/O2', held: true }
      ]);
    });

    it('saves an order with several positions of the same item for one holder', async () => {
      const event = await addEvent('festival-2026');
      await addUser('user-1', 'person@example.org');
      await linkAccount('user-1', 'cust-1');
      await addTickets(
        [
          ['cust-1', makeTicket(11)],
          ['cust-1', makeTicket(11)]
        ],
        asPool()
      );
      await addEmailTickets(
        [
          ['person@example.org', makeTicket(12)],
          ['person@example.org', makeTicket(12)]
        ],
        asPool()
      );

      await expect(userHasTicket('user-1', event)).resolves.toBe(true);
      const accounts = await client.query('SELECT count(*)::int AS n FROM account_ticket');
      const emails = await client.query('SELECT count(*)::int AS n FROM email_ticket');
      expect([accounts.rows[0].n, emails.rows[0].n]).toEqual([1, 1]);
    });

    it('userHasEventTicketSql tells held and canceled tickets apart', async () => {
      const event = await addEvent('festival-2026');
      await addUser('user-1', 'person@example.org');
      await addUser('user-2', 'other@example.org');
      await addEmailTickets([['person@example.org', makeTicket(11)]], asPool(), true);
      await addEmailTickets([['other@example.org', makeTicket(11, 'O2')]], asPool());

      const res = await client.query(
        `SELECT u.id,
           ${userHasEventTicketSql('u.id', '$1', '$2')} AS held,
           ${userHasEventTicketSql('u.id', '$1', '$2', true)} AS canceled
         FROM "user" u ORDER BY u.id`,
        [event, defaultTicketOrganiser()]
      );
      expect(res.rows).toEqual([
        { id: 'user-1', held: false, canceled: true },
        { id: 'user-2', held: true, canceled: false }
      ]);
    });
  });
});
