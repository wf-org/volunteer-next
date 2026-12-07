/**
 * Ticketing integration library
 * @since 2026-11-26
 * @author Michael Townsend <@continuities>
 */

import { inTransaction } from '@/db';
import { getOrders, getOrganiser, getOrganisers } from '@/service/pretix-service';
import {
  addEmailTickets,
  addTickets,
  clearTicketsForOrders,
  getLastSuccessfulSync,
  normaliseTicketEmail,
  removeShiftsForLostTickets,
  saveTicketSyncHistory
} from '@/service/ticketing-service';
import { ticketToString } from '@/utils/ticket';
import { isTicketingEnabled } from './environment';
import { type PoolClient } from 'pg';

/**
 * Fetches all purchased tickets from the ticketing provider
 * and updates the ticketing tables with the most recent data.
 */
export const syncTickets = async () => {
  if (!isTicketingEnabled()) {
    return;
  }
  const systemOrganiser = process.env.PRETIX_ORGANISER;
  const ticketingProvider = process.env.TICKETING_PROVIDER as TicketProvider;
  try {
    const organisersData = systemOrganiser
      ? [await getOrganiser(systemOrganiser)]
      : await getOrganisers();
    const organiserKeys = organisersData.map((o) => o.slug);
    const lastSync = await getLastSuccessfulSync(ticketingProvider, organiserKeys);
    const organisers = await Promise.all(
      organisersData.map<Promise<[TicketOrganiser, WithTimestamp<PretixOrder[]>]>>(async (o) => {
        return [
          o.slug,
          await getOrders({
            organiser: o.slug,
            since: lastSync[o.slug]
          })
        ];
      })
    );

    if (organisers.length === 0) {
      return;
    }

    const earliestTimestamp = organisers.reduce((prev, curr) =>
      new Date(prev[1].timestamp) < new Date(curr[1].timestamp) ? prev : curr
    )[1].timestamp;
    const orders = organisers.flatMap(([organiser, { data }]) =>
      data.map((order) => ({ order, organiser }))
    );
    return await inTransaction(async (client) => {
      await syncTicketsForOrders(orders, client);
      if (!isNaN(Date.parse(earliestTimestamp))) {
        // Only save sync history if there's a valid timestamp
        await saveTicketSyncHistory(
          ticketingProvider,
          organiserKeys,
          'success',
          earliestTimestamp,
          client
        );
      }
    });
  } catch (e) {
    console.error('Failed to sync tickets', e);
    // We could save the failure to the sync history table here.
    // For now, skipping it until it becomes important.
  }
};

/**
 * Updates the ticketing tables from the provided Order information. Each order's tickets are
 * replaced with its current paid positions, so tickets from canceled orders or positions, and
 * from positions given to someone else, are removed. A position belongs to its Pretix attendee
 * email, or to the order's Pretix customer account when it has no attendee email.
 * @param orders Order+Organiser pairs to generate tickets from
 * @param client Optional PoolClient for transaction support
 */
export const syncTicketsForOrders = async (
  orders: { order: PretixOrder; organiser: TicketOrganiser }[],
  client?: PoolClient
) => {
  if (!isTicketingEnabled()) {
    return;
  }
  const authProvider = process.env.OAUTH_PROVIDER_ID!;
  const orderRefs: string[] = [];
  const accountTickets: [AccountId, OrderedTicket][] = [];
  const emailTickets: [string, OrderedTicket][] = [];
  for (const { order, organiser } of orders) {
    const orderRef = `${organiser}/${order.event}/${order.code}`;
    orderRefs.push(orderRef);
    if (order.status !== 'p') {
      continue;
    }
    for (const position of order.positions) {
      if (position.canceled) {
        continue;
      }
      const ticket: OrderedTicket = {
        provider: 'pretix',
        organiser,
        event: order.event,
        id: position.item,
        orderRef
      };
      const email = normaliseTicketEmail(position.attendee_email);
      if (email) {
        emailTickets.push([email, ticket]);
      } else if (order.customer) {
        accountTickets.push([order.customer, ticket]);
      }
    }
  }

  const databaseActions = async (client: PoolClient) => {
    const previous = await clearTicketsForOrders(orderRefs, client);
    await addTickets(accountTickets, client);
    await addEmailTickets(emailTickets, client);
    const lostAccountTickets = notIn(previous.accounts, accountTickets);
    const lostEmailTickets = notIn(previous.emails, emailTickets);
    if (lostAccountTickets.length > 0 || lostEmailTickets.length > 0) {
      await removeShiftsForLostTickets(lostAccountTickets, authProvider, client, lostEmailTickets);
    }
  };

  if (client) {
    return databaseActions(client);
  }

  return inTransaction(databaseActions);
};

/** Holder+Ticket pairs from the first list that the second list does not contain */
const notIn = <T extends string>(
  pairs: [T, OrderedTicket][],
  remaining: [T, OrderedTicket][]
): [T, OrderedTicket][] => {
  const key = ([holder, ticket]: [T, OrderedTicket]) =>
    `${holder}|${ticketToString(ticket)}|${ticket.orderRef}`;
  const kept = new Set(remaining.map(key));
  return pairs.filter((pair) => !kept.has(key(pair)));
};
