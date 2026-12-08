/**
 * Service for managing tickets and ticket requirements in the database
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import pool from '@/db';
import { isTicketingEnabled } from '@/lib/environment';
import { ticketFromString, ticketToString } from '@/utils/ticket';
import { PoolClient } from 'pg';
import { cache } from 'react';

/**
 * Fetches ticket requirements for an event
 * @param event The eventId for which to fetch ticket requirements
 * @returns A promise resolving to a list of Ticket objects
 */
export const getTicketRequirementsForEvent = async (event: EventId): Promise<Ticket[]> => {
  if (!isTicketingEnabled()) {
    return [];
  }
  const res = await pool.query(
    `
        SELECT
          "eventId",
          "ticket"
        FROM ticket_requirement
        WHERE "eventId" = $1
     `,
    [event]
  );
  return res.rows.map((row) => ticketFromString(row.ticket));
};

/**
 * Adds ticket requirements to an event
 * @param event The eventId for which to add ticket requirements
 * @param toAdd List of TicketStrings to add to the event
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const addTicketRequirementsToEvent = async (
  event: EventId,
  toAdd: TicketString[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || toAdd.length === 0) {
    return;
  }
  const db = client || pool;
  const placeholders = toAdd
    .map((_, index) => {
      const base = index * 2;
      return `($${base + 1}, $${base + 2})`;
    })
    .join(', ');
  const params = toAdd.flatMap((ticket) => [event, ticket]);
  await db.query(
    `
      INSERT INTO "ticket_requirement" ("eventId", "ticket")
      VALUES ${placeholders}
      ON CONFLICT ("eventId", "ticket") DO NOTHING
    `,
    params
  );
};

/**
 * Removes ticket requirements from an event
 * @param event The eventId for which to remove ticket requirements
 * @param toRemove List of TicketStrings to remove from the event
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const removeTicketRequirementsFromEvent = async (
  event: EventId,
  toRemove: TicketString[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || toRemove.length === 0) {
    return;
  }
  const db = client || pool;
  await db.query(
    `
    DELETE FROM ticket_requirement
    WHERE "eventId" = $1
    AND "ticket" = ANY($2::text[])
    `,
    [event, toRemove]
  );
};

/**
 * Splits Holder+Ticket pairs into parallel arrays, for unnest(), without duplicates: an order
 * can have several positions of the same item for one holder, and ON CONFLICT DO UPDATE
 * rejects a row proposed twice in one INSERT
 */
const getHolderTicketParams = (holderTickets: [string, OrderedTicket][]) => {
  const holdersParam: string[] = [];
  const ticketsParam: TicketString[] = [];
  const orderRefsParam: string[] = [];
  const seen = new Set<string>();
  for (const [holder, ticket] of holderTickets) {
    const ticketString = ticketToString(ticket);
    const key = `${holder}|${ticketString}|${ticket.orderRef}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    holdersParam.push(holder);
    ticketsParam.push(ticketString);
    orderRefsParam.push(ticket.orderRef);
  }
  return { holdersParam, ticketsParam, orderRefsParam };
};

/**
 * SQL for the end of a ticket INSERT. Active tickets replace a canceled record of the same
 * ticket; canceled ones never replace an active one.
 */
const onTicketConflictSql = (canceled: boolean) =>
  canceled ? 'ON CONFLICT DO NOTHING' : 'ON CONFLICT DO UPDATE SET "canceledAt" = NULL';

/**
 * Saves tickets to the database, by accountId
 * @param accountTickets list of Account+Ticket pairs to add
 * @param client Optional PoolClient for transactions
 * @param canceled Whether to record the tickets as canceled rather than held
 * @returns Promise<void>
 */
export const addTickets = async (
  accountTickets: [AccountId, OrderedTicket][],
  client?: PoolClient,
  canceled = false
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const db = client || pool;
  const { holdersParam, ticketsParam, orderRefsParam } = getHolderTicketParams(accountTickets);

  if (holdersParam.length === 0) {
    return;
  }

  await db.query(
    `
    INSERT INTO account_ticket ("accountId", "ticket", "orderRef", "canceledAt")
    SELECT *, CASE WHEN $4::boolean THEN now() END
    FROM unnest($1::text[], $2::text[], $3::text[])
    ${onTicketConflictSql(canceled).replace('ON CONFLICT', 'ON CONFLICT ("accountId", "ticket", "orderRef")')}
    `,
    [holdersParam, ticketsParam, orderRefsParam, canceled]
  );
};

/**
 * Saves tickets to the database, by attendee email
 * @param emailTickets list of Email+Ticket pairs to add. Emails must be normalised.
 * @param client Optional PoolClient for transactions
 * @param canceled Whether to record the tickets as canceled rather than held
 * @returns Promise<void>
 */
export const addEmailTickets = async (
  emailTickets: [string, OrderedTicket][],
  client?: PoolClient,
  canceled = false
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const db = client || pool;
  const { holdersParam, ticketsParam, orderRefsParam } = getHolderTicketParams(emailTickets);

  if (holdersParam.length === 0) {
    return;
  }

  await db.query(
    `
    INSERT INTO email_ticket ("email", "ticket", "orderRef", "canceledAt")
    SELECT *, CASE WHEN $4::boolean THEN now() END
    FROM unnest($1::text[], $2::text[], $3::text[])
    ${onTicketConflictSql(canceled).replace('ON CONFLICT', 'ON CONFLICT ("email", "ticket", "orderRef")')}
    `,
    [holdersParam, ticketsParam, orderRefsParam, canceled]
  );
};

/**
 * Removes every ticket of the given orders, held or canceled, from both accounts and emails
 * @param orderRefs The orders whose tickets to remove
 * @param client Optional PoolClient for transactions
 * @returns The Account+Ticket and Email+Ticket pairs that were held (not canceled) before
 */
export const clearTicketsForOrders = async (
  orderRefs: string[],
  client?: PoolClient
): Promise<{ accounts: [AccountId, OrderedTicket][]; emails: [string, OrderedTicket][] }> => {
  if (!isTicketingEnabled() || orderRefs.length === 0) {
    return { accounts: [], emails: [] };
  }
  const db = client || pool;
  const toPairs = (
    rows: { holder: string; ticket: TicketString; orderRef: string; held: boolean }[]
  ) =>
    rows
      .filter((row) => row.held)
      .map<
        [string, OrderedTicket]
      >((row) => [row.holder, { ...ticketFromString(row.ticket), orderRef: row.orderRef }]);
  const accounts = await db.query(
    `
    DELETE FROM account_ticket
    WHERE "orderRef" = ANY($1::text[])
    RETURNING "accountId" AS holder, "ticket", "orderRef", "canceledAt" IS NULL AS held
    `,
    [orderRefs]
  );
  const emails = await db.query(
    `
    DELETE FROM email_ticket
    WHERE "orderRef" = ANY($1::text[])
    RETURNING "email" AS holder, "ticket", "orderRef", "canceledAt" IS NULL AS held
    `,
    [orderRefs]
  );
  return { accounts: toPairs(accounts.rows), emails: toPairs(emails.rows) };
};

/**
 * Saves sync history to the database
 * @param provider Provider that was synced
 * @param organiser The list of organisers that were synced
 * @param status Status of the sync
 * @param client Optional PoolClient for transactions
 * @returns Promise<void>
 */
export const saveTicketSyncHistory = async (
  provider: TicketProvider,
  organisers: TicketOrganiser[],
  status: TicketSyncHistoryStatus,
  time: DatetimeString,
  client?: PoolClient
) => {
  if (!isTicketingEnabled() || organisers.length === 0) {
    return;
  }
  const db = client || pool;
  const placeholders = organisers
    .map((_, index) => {
      const base = index * 4;
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`;
    })
    .join(', ');
  const params = organisers.flatMap((organiser) => [provider, organiser, status, time]);
  await db.query(
    `
    INSERT INTO ticket_sync_history ("provider", "organiser", "status", "createdAt")
    VALUES ${placeholders}
    `,
    params
  );
};

/**
 * Gets the last time each specified organiser was successfully synced, in ISO datetime string format
 * @param provider Provider to check
 * @param organisers List of organisers to check
 * @param client Optional PoolClient for transactions
 * @returns A mapping of organisers to their last successful sync in ISO string format
 */
export const getLastSuccessfulSync = async (
  provider: TicketProvider,
  organisers: TicketOrganiser[],
  client?: PoolClient
): Promise<Record<TicketOrganiser, DatetimeString>> => {
  const db = client || pool;
  const { rows } = await db.query(
    `
    SELECT DISTINCT ON (organiser) "createdAt", organiser
    FROM ticket_sync_history
    WHERE provider = $1
    AND organiser = ANY($2::text[])
    AND status = 'success'
    ORDER BY organiser, "createdAt" DESC
    `,
    [provider, organisers]
  );
  return Object.fromEntries(
    rows.map(({ organiser, createdAt }) => [organiser, createdAt.toISOString()])
  );
};

/**
 * Fetches all tickets for a UserId
 * @param userId The UserId for which to fetch tickets
 * @returns A list of Tickets for that UserId
 */
export const getTicketsForUser = async (userId: UserId): Promise<Ticket[]> => {
  if (!isTicketingEnabled()) {
    return [];
  }
  const res = await pool.query(
    `
    SELECT ticket, "orderRef"
    FROM account_ticket
    JOIN account ON account_ticket."accountId" = account."accountId"
    WHERE account."userId" = $1 AND account_ticket."canceledAt" IS NULL
    UNION
    SELECT et.ticket, et."orderRef"
    FROM email_ticket et
    JOIN "user" u ON et.email = LOWER(TRIM(u.email))
    WHERE u.id = $1 AND et."canceledAt" IS NULL
    `,
    [userId]
  );
  return res.rows.map((row) => ({ ...ticketFromString(row.ticket), orderRef: row.orderRef }));
};

/**
 * The organiser that an event's default ticket requirement is scoped to, or null for any
 */
export const defaultTicketOrganiser = (): TicketOrganiser | null =>
  process.env.PRETIX_ORGANISER?.trim() || null;

/**
 * SQL condition: does the ticket meet the event's ticket requirements?
 * An event with ticket requirements accepts only those tickets. An event with none accepts
 * any ticket (any item) for the Pretix event with the same slug, from the organiser in the
 * given parameter, or from any organiser when that parameter is null.
 * @param ticket SQL expression for the TicketString
 * @param event Alias of the event row
 * @param organiserParam Placeholder of the organiser parameter, e.g. '$3'
 */
const ticketMeetsEventSql = (ticket: string, event: string, organiserParam: string) => `
  CASE
    WHEN EXISTS (SELECT 1 FROM ticket_requirement req WHERE req."eventId" = ${event}.id)
      THEN EXISTS (
        SELECT 1 FROM ticket_requirement req
        WHERE req."eventId" = ${event}.id AND req.ticket = ${ticket}
      )
    ELSE split_part(${ticket}, '/', 3) = ${event}.slug
      AND (${organiserParam}::text IS NULL OR split_part(${ticket}, '/', 2) = ${organiserParam}::text)
  END`;

/**
 * SQL for every ticket each user holds (or, with canceled, once held), as ("userId", ticket):
 * through their linked accounts, and by attendee email.
 */
const userTicketsSql = (canceled = false) => {
  const state = canceled ? 'IS NOT NULL' : 'IS NULL';
  return `
  SELECT acc."userId", atk.ticket
  FROM account acc
  JOIN account_ticket atk ON atk."accountId" = acc."accountId"
  WHERE atk."canceledAt" ${state}
  UNION ALL
  SELECT u.id AS "userId", et.ticket
  FROM "user" u
  JOIN email_ticket et ON et.email = LOWER(TRIM(u.email))
  WHERE et."canceledAt" ${state}`;
};

/**
 * SQL condition: does the user hold a ticket that meets the event's requirements?
 * See ticketMeetsEventSql for what an event accepts.
 * @param user SQL expression for the UserId
 * @param eventIdParam Placeholder of the EventId parameter, e.g. '$2'
 * @param organiserParam Placeholder of the default organiser parameter (defaultTicketOrganiser)
 * @param canceled Check for canceled tickets instead of held ones
 */
export const userHasEventTicketSql = (
  user: string,
  eventIdParam: string,
  organiserParam: string,
  canceled = false
) => `
  EXISTS (
    SELECT 1
    FROM event ev
    JOIN (${userTicketsSql(canceled)}) ut ON ut."userId" = ${user}
    WHERE ev.id = ${eventIdParam} AND ${ticketMeetsEventSql('ut.ticket', 'ev', organiserParam)}
  )`;

/**
 * Returns whether or not a user has a ticket to an event
 * @param userId The UserId to check
 * @param eventId The EventId to check
 * @returns true if the user holds a ticket that meets the event's requirements (any ticket for
 * the Pretix event with the same slug, when the event has none), or ticketing is disabled
 */
export const userHasTicket = cache(async (userId: UserId, eventId: EventId): Promise<boolean> => {
  if (!isTicketingEnabled()) {
    return true; // Without a ticketing provider, we all "have tickets"
  }
  const res = await pool.query(
    `
    SELECT ${userHasEventTicketSql('$1', '$2', '$3')} AS "hasTicket"
    `,
    [userId, eventId, defaultTicketOrganiser()]
  );
  return res.rows[0].hasTicket;
});

/**
 * Removes the shift signups of volunteers who have just lost a ticket that meets an event's
 * requirements (see userHasTicket), and no longer hold any other ticket that does.
 * @param canceled Account+Ticket pairs that were just lost
 * @param accountProvider The auth provider id that the accounts belong to (e.g. 'pretix')
 * @param client Optional PoolClient for transactions
 * @param canceledByEmail Email+Ticket pairs that were just lost. Emails must be normalised.
 * @returns The signups that were removed, for logging or notifying the volunteers
 */
export const removeShiftsForLostTickets = async (
  canceled: [AccountId, OrderedTicket][],
  accountProvider: string,
  client?: PoolClient,
  canceledByEmail: [string, OrderedTicket][] = []
): Promise<{ userId: UserId; shiftId: ShiftId; eventId: EventId }[]> => {
  if (!isTicketingEnabled() || (canceled.length === 0 && canceledByEmail.length === 0)) {
    return [];
  }
  const db = client || pool;
  const accountParams = getHolderTicketParams(canceled);
  const emailParams = getHolderTicketParams(canceledByEmail);
  const res = await db.query(
    `
    WITH canceled AS (
      SELECT acc."userId", c.ticket
      FROM unnest($1::text[], $2::text[]) AS c("accountId", ticket)
      JOIN account acc ON acc."accountId" = c."accountId" AND acc."providerId" = $3
      UNION
      SELECT u.id AS "userId", ce.ticket
      FROM unnest($5::text[], $6::text[]) AS ce(email, ticket)
      JOIN "user" u ON LOWER(TRIM(u.email)) = ce.email
    ),
    affected AS (
      SELECT DISTINCT c."userId", e.id AS "eventId"
      FROM canceled c
      JOIN event e ON ${ticketMeetsEventSql('c.ticket', 'e', '$4')}
    ),
    held AS (${userTicketsSql()})
    DELETE FROM shift_volunteer sv
    USING affected a, shift s, team t
    WHERE sv.user_id = a."userId"
      AND s.id = sv.shift_id
      AND t.id = s."teamId"
      AND t."eventId" = a."eventId"
      AND NOT EXISTS (
        SELECT 1
        FROM event e2
        JOIN held h ON h."userId" = a."userId"
        WHERE e2.id = a."eventId" AND ${ticketMeetsEventSql('h.ticket', 'e2', '$4')}
      )
    RETURNING sv.user_id AS "userId", sv.shift_id AS "shiftId", a."eventId"
    `,
    [
      accountParams.holdersParam,
      accountParams.ticketsParam,
      accountProvider,
      defaultTicketOrganiser(),
      emailParams.holdersParam,
      emailParams.ticketsParam
    ]
  );
  return res.rows;
};
