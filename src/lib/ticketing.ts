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
  getTicketRequirementsForEvent,
  removeShiftsForLostTickets,
  saveTicketSyncHistory
} from '@/service/ticketing-service';
import { normaliseOptionalEmail } from '@/utils/email';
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

/** A ticket from one position of a Pretix order, with everyone it could belong to */
export interface OrderPositionTicket {
  ticket: OrderedTicket;
  /** The position's attendee email, normalised, if it has one */
  attendeeEmail: string | null;
  attendeeName?: string;
  /** The Pretix customer account that placed the order, if any */
  customer: AccountId | null;
  /** The order's contact email, normalised */
  orderEmail: string | null;
  /** The order or the position was canceled */
  canceled: boolean;
}

/**
 * The tickets in a paid or canceled order, one per position. Other orders (pending, expired)
 * have none.
 * @param order The Pretix order
 * @param organiser The organiser the order belongs to
 */
export const getOrderPositionTickets = (
  order: PretixOrder,
  organiser: TicketOrganiser
): OrderPositionTicket[] => {
  if (order.status !== 'p' && order.status !== 'c') {
    return [];
  }
  const orderRef = `${organiser}/${order.event}/${order.code}`;
  return order.positions.map((position) => ({
    ticket: { provider: 'pretix', organiser, event: order.event, id: position.item, orderRef },
    attendeeEmail: normaliseOptionalEmail(position.attendee_email),
    attendeeName: position.attendee_name?.trim() || undefined,
    customer: order.customer,
    orderEmail: normaliseOptionalEmail(order.email),
    canceled: order.status === 'c' || position.canceled
  }));
};

/**
 * Updates the ticketing tables from the provided Order information. Each order's tickets are
 * replaced with its current positions: paid ones are held, canceled ones are kept as canceled.
 * Anyone who no longer holds a ticket they held before (canceled, or given to someone else)
 * loses the shifts it gave them access to. A position belongs to its Pretix attendee email,
 * or to the order's Pretix customer account when it has no attendee email.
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
  const held = {
    accounts: [] as [AccountId, OrderedTicket][],
    emails: [] as [string, OrderedTicket][]
  };
  const canceled = {
    accounts: [] as [AccountId, OrderedTicket][],
    emails: [] as [string, OrderedTicket][]
  };
  for (const { order, organiser } of orders) {
    orderRefs.push(`${organiser}/${order.event}/${order.code}`);
    for (const position of getOrderPositionTickets(order, organiser)) {
      const target = position.canceled ? canceled : held;
      if (position.attendeeEmail) {
        target.emails.push([position.attendeeEmail, position.ticket]);
      } else if (position.customer) {
        target.accounts.push([position.customer, position.ticket]);
      }
    }
  }

  const databaseActions = async (client: PoolClient) => {
    const previous = await clearTicketsForOrders(orderRefs, client);
    await addTickets(canceled.accounts, client, true);
    await addEmailTickets(canceled.emails, client, true);
    await addTickets(held.accounts, client);
    await addEmailTickets(held.emails, client);
    const lostAccountTickets = notIn(previous.accounts, held.accounts);
    const lostEmailTickets = notIn(previous.emails, held.emails);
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

/** Someone who holds a ticket for an event, by the email to give their volunteer account */
export interface EventTicketHolder {
  email: string;
  name?: string;
}

/**
 * Fetches the Pretix orders for the tickets an event accepts, refreshes those orders' tickets,
 * and returns everyone they belong to, by email: the attendee email, or the order's email for
 * a position without one. Tickets the event doesn't accept are ignored.
 * An event with ticket requirements accepts those tickets. One without accepts any ticket for
 * the Pretix event with the same slug, from PRETIX_ORGANISER, or from any organiser if unset.
 * @param event The event to import ticket holders for
 * @returns Who holds a ticket, and the emails whose tickets were all canceled
 */
export const syncEventTicketHolders = async (
  event: Pick<EventInfo, 'id' | 'slug'>
): Promise<{ holders: EventTicketHolder[]; canceledEmails: string[] }> => {
  const requirements = await getTicketRequirementsForEvent(event.id);
  const required = new Set(requirements.map(ticketToString));
  const configuredOrganiser = process.env.PRETIX_ORGANISER?.trim();

  const sources =
    requirements.length > 0
      ? [...new Map(requirements.map((r) => [`${r.organiser}/${r.event}`, r])).values()].map(
          (r) => ({ organiser: r.organiser, event: r.event })
        )
      : (configuredOrganiser
          ? [configuredOrganiser]
          : (await getOrganisers()).map((o) => o.slug)
        ).map((organiser) => ({ organiser, event: event.slug }));

  // Without a configured organiser, the event's slug is looked up at every organiser,
  // and most won't have it
  const mayBeMissing = requirements.length === 0 && !configuredOrganiser;
  const orders = (
    await Promise.all(
      sources.map(async (source) => {
        try {
          const { data } = await getOrders(source);
          return data.map((order) => ({ order, organiser: source.organiser }));
        } catch (error) {
          if (mayBeMissing && /: 404 /.test((error as Error).message)) {
            return [];
          }
          throw error;
        }
      })
    )
  ).flat();

  await syncTicketsForOrders(orders);

  const holders = new Map<string, EventTicketHolder>();
  const canceledEmails = new Set<string>();
  for (const { order, organiser } of orders) {
    for (const position of getOrderPositionTickets(order, organiser)) {
      if (required.size > 0 && !required.has(ticketToString(position.ticket))) {
        continue;
      }
      const email = position.attendeeEmail ?? position.orderEmail;
      if (!email) {
        continue;
      }
      if (position.canceled) {
        canceledEmails.add(email);
      } else if (!holders.get(email)?.name) {
        holders.set(email, { email, name: position.attendeeName });
      }
    }
  }
  return {
    holders: [...holders.values()],
    canceledEmails: [...canceledEmails].filter((email) => !holders.has(email))
  };
};
