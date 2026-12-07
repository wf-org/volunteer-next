-- Tickets held by the attendee email that Pretix has for an order position, matched to users
-- by email. Positions without an attendee email belong to the order's customer account,
-- in account_ticket. Emails are stored trimmed and lowercased.
create table "email_ticket" (
    "email" text not null,
    "ticket" text not null,
    "orderRef" text not null,
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "updatedAt" timestamptz default CURRENT_TIMESTAMP not null,
    primary key ("email", "ticket", "orderRef")
);

-- Syncing replaces each order's tickets, so both tables are looked up by order
create index on "email_ticket" ("orderRef");
create index on "account_ticket" ("orderRef");
