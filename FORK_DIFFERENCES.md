# Differences from upstream

This fork is [wf-org/volunteer-next](https://github.com/wf-org/volunteer-next). This file lists what it adds or changes compared with upstream [bonfire-network/volunteer-next](https://github.com/bonfire-network/volunteer-next).

- Upstream base: `main` at `5382ae1` ("patch (#80)").
- Fork state compared: the `bonfire-wf-parity` branch, including the uncommitted Pretix consolidation.

## Events

- **Clone event**: a new event can be created from an existing one. Teams, qualifications, shifts and shift requirements are copied. Volunteers, sign-ups and team-lead roles are not (`cloneEventStructure` in `src/service/event-service.ts`).
- **Time format**: each event chooses a 12h or 24h clock (`event.timeFormat`). Date pickers and shift lists follow the event's setting.
- **Required volunteer hours**: each event has a minimum number of hours per volunteer (`event.requiredVolunteerHours`). The volunteer list can filter on it.

## Shifts

- **Partial-hour shifts**: shift length and credited hours can be set in quarter hours (`numeric(7,2)`, constraint v028).
- **Credited hours**: a shift can credit a different number of hours than its length (`shift.volunteerHours`).
- **Active / inactive shifts**: the `isActive` flag now takes effect. Inactive shifts are visible only to admins, the event's organisers and the team's leads (`canViewShift` and `filterVisibleShifts` in `src/utils/permissions.ts`).
- **Pretalx import**: on the Shifts page, "Import from pretalx" creates one shift per confirmed session in the latest published pretalx schedule and assigns the speakers by email.
  - Imported shifts start inactive.
  - Re-running the import updates existing shifts (matched on `shift.pretalxRef`) and keeps their Active setting.
  - Settings: `PRETALX_API_BASE_URL`, `PRETALX_API_TOKEN`, `PRETALX_EVENT_SLUG`.
- **Admin shift assignment**: admins can sign a volunteer up for shifts from that user's profile page.

## Teams

- Teams are listed alphabetically.
- The team description is shown in the team view.
- `REQUIRE_TEAM_LEAD` (default `true`) controls whether a team needs a lead.
- `DEFAULT_TEAM_CONTACT_ADDRESS` pre-fills the contact address of new teams.

## Volunteers

- **The "all volunteers" page is restricted**: only admins see it in the menu and can open it. Upstream, organisers also can.
- **New filters**:
  - by event
  - below the event's minimum hours
  - cancelled Pretix ticket (has only cancelled tickets for the event)
- **Event membership**: a user counts as part of an event if they hold a ticket the event accepts, or have a shift or role in it. A user whose ticket for the event was cancelled does not count through the shift-or-role rule.
- **Import volunteers from Pretix**: creates or restores volunteer accounts for everyone holding a ticket the event accepts. Each holder is identified by the attendee email, or by the order email when the ticket has no attendee email.
  - The button appears only when ticketing is enabled.
  - The import does not overwrite an existing user's chosen name.
- **Name display**: viewers without full-name access see shortened names ("Jane Q. Smith" becomes "Jane S.").
- **Email visibility**: upstream shows the email addresses of team leads and organisers to all volunteers. The fork does not; emails are shown only to people with email access, and to the user themselves.

## Ticketing (Pretix)

Upstream's ticket check is kept, with these changes:

- **Default rule**: an event with no connected tickets accepts any ticket for the Pretix event with the same slug. If `PRETIX_ORGANISER` is set, only that organiser's tickets count. Upstream, such an event has no default.
- **Ticket owner**: a ticket belongs to its Pretix attendee email (table `email_ticket`, v031). It falls back to the customer account that placed the order. Upstream, tickets belong only to the customer account.
- **Order sync**: a synced order's tickets replace its old ones, so tickets that were reassigned or cancelled are removed. Volunteers who lose their only qualifying ticket are removed from that event's shifts.
- **Cancelled tickets are kept**: they are stored with a `canceledAt` time (v032). They don't count as held, but the "cancelled ticket" filter uses them.
- **Removed**: the unused `PRETIX_REQUIRE_VALID_TICKET` check.

## Email

- **Bulk email**: admins and organisers can email everyone in the filtered volunteer list.
- **Deferred shift emails**: a signup email is queued with its template and parameters (v029) and built when it is sent, so it shows the volunteer's shifts as they are at that time.
  - Signups made within the delay are combined into one email.
  - The delay is `SHIFT_EMAIL_DELAY_MINUTES`, default 10.
  - The mailer asks the app to build the email at `/api/email/render`, authenticated with `MAILER_SECRET`.
  - `WEB_URL` sets the base URL for links in emails when `BETTER_AUTH_URL` is unset.
- **Email layout**: emails use a new shared HTML layout (`src/email/layout.tsx`).
- **Retries**: queueing a new message for a recipient resets the retry count.

## Activity log

- A new admin page at `/log` (table `activity_log`, v030) records:
  - sign-ups
  - changes to shifts, roles, events, teams and qualifications
  - emails dropped by the mailer
- Queued, sent and failed emails are shown alongside the log entries.
- The log can be filtered by category, event, search text and date range.

## Content

- Markdown rendering (`src/ui/markdown`) for descriptions.
- Rewritten text on the home page and in the user form.
- US spelling in the user-facing text.

## Development

- `npm run db:seed` (`db/seed.mts`) fills a local database with example data. `SEED_PASSWORD` sets the password of the seeded accounts.

## Deployment (inactive unless configured)

The fork can run on AWS Lambda. Docker deployments are unaffected unless these settings are present.

- **Lambda images**: every Dockerfile (app, mailer, upload cleaner, `db/migrator`) has a `lambda` build stage. The app image includes the AWS Lambda Web Adapter.
- **Secrets from SSM**: any environment variable can be written as `ssm:/path`. The app and the mailer resolve these from Parameter Store at startup.
- **S3 uploads**: `UPLOADS_BUCKET` stores uploaded images in S3 instead of on disk.
- **Immediate mail**: `MAILER_FUNCTION` makes the app invoke the mailer Lambda as soon as mail is queued.
- **Migrations without Liquibase**: `db/migrator` applies the same `db/scripts` without Liquibase and records them in `schema_migrations`.
  - On its first run it imports Liquibase's history.
  - It recognises renamed scripts by checksum.
  - Run it locally with `npm run migrator:migrate`.
- **CI**: `.github/workflows/build-images.yml` builds the images, runs migrations and updates the functions. It runs only when the repository variable `AWS_DEPLOY_ROLE_ARN` is set.
- **Production config**:
  - Plain settings are in `deploy/prod/env`.
  - Secrets are in `deploy/prod/env.secrets.enc`, encrypted with SOPS (`.sops.yaml`). They are Wildfire-specific.
- Dependabot is configured for the GitHub Actions.

## Database migrations added

| Script | Change |
| --- | --- |
| v024 | `event.timeFormat`, `event.requiredVolunteerHours`, `shift.description`, `shift.volunteerHours` (`IF NOT EXISTS`) |
| v025 | `shift.pretalxRef` |
| v026 | `event_volunteer` table (no longer used once the uncommitted Pretix consolidation is applied) |
| v027 | `event_volunteer.cancelled_at` |
| v028 | quarter-hour `durationHours` / `volunteerHours` |
| v029 | deferred email (`email.template`, `email.params`) |
| v030 | `activity_log` |
| v031 | `email_ticket`, plus `orderRef` indexes |
| v032 | `canceledAt` on `account_ticket` and `email_ticket` |

## New environment variables

`OAUTH_ADMIN_EMAILS`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `PRETALX_API_BASE_URL`, `PRETALX_API_TOKEN`, `PRETALX_EVENT_SLUG`, `SEED_PASSWORD`, `MAILER_SECRET`, `MAILER_FUNCTION`, `SHIFT_EMAIL_DELAY_MINUTES`, `WEB_URL`, `UPLOADS_BUCKET`, `DEFAULT_TEAM_CONTACT_ADDRESS`, `REQUIRE_TEAM_LEAD`. See `.env.example`.
