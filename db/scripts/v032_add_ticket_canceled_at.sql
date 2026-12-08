-- Synced orders keep their canceled tickets, marked with when they were seen canceled, so
-- volunteers whose ticket for an event was canceled can be found. Only tickets without
-- "canceledAt" are held.
alter table "account_ticket" add column "canceledAt" timestamptz;
alter table "email_ticket" add column "canceledAt" timestamptz;
