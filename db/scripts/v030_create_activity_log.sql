-- Record of who did what, shown in the admin log. Ids are kept without foreign keys so
-- entries outlive the shifts, teams and users they mention; "details" keeps names as they were.
create table if not exists "activity_log" (
    "id" uuid not null primary key default uuid_generate_v4(),
    "createdAt" timestamptz default CURRENT_TIMESTAMP not null,
    "type" text not null,
    -- Who did it; null for the system (imports, the mailer, first-admin setup)
    "actorId" text,
    -- Who it happened to (the volunteer signed up, the user given a role)
    "userId" text,
    "eventId" uuid,
    "teamId" uuid,
    "shiftId" uuid,
    "details" jsonb not null default '{}'
);

create index if not exists "activity_log_created_at_idx" on "activity_log" ("createdAt" desc);
create index if not exists "activity_log_event_id_idx" on "activity_log" ("eventId", "createdAt" desc);
