# volunteer-next

A system to support the organisation of alternative arts festivals.

## Technologies

- [React](https://react.dev/) - Rendering
- [Next.js](https://nextjs.org) - Routing and server-side rendering
- [Better Auth](https://www.better-auth.com/) - Authentication
- [Radix UI](https://www.radix-ui.com/) - UI components
- [Tanstack Query](https://tanstack.com/query/latest) - Data querying
- [PostgreSQL](https://www.postgresql.org/) - Data persistence
- [Liquibase](https://www.liquibase.com/) - Database schema migrations
- [Docker](https://www.docker.com/) - System architecture

## Getting Started

1. Install dependencies: `npm install`
2. Copy `.env.example` to `.env.local`
3. Create an AUTH_SECRET token: `npx auth secret`
4. Fill in all the `.env.local` placeholder values
5. Set up your database:
   - **Option A (Local Docker)**: Start the database: `npm run db:start`
   - **Option B (Neon or other hosted Postgres)**: Set `POSTGRES_URL` in `.env.local` (e.g. `postgresql://user:password@host/dbname?sslmode=require`) and run migrations: `npm run neon:migrate`
6. Optional: fill the local database with example data: `npm run db:seed` (`-- --reset` to start over). It prints the accounts you can sign in as.
7. Run development server: `npm run dev`
8. Visit http://localhost:3000

## Development workflow

1. Pull `main`
2. Create a new branch for your change
3. Implement and test your work in your branch
4. Open a Pull Request in GitHub to merge your branch into `main`
5. Get at least one 👍 on your PR and then squash merge it

## Using Pretix as an auth provider for local development

Sideburn uses its Pretix instance as the authentication provider for volunteering. Here's how to set it up:

1. If using a local Pretix instance, set it up first:
   1. Checkout Pretix: `git clone git@github.com:tohyperborea/pretix.git`
   2. Build the docker image: `docker build -t local_pretix .`
   3. Start the docker container: `docker run -p 8000:80 local_pretix`
   4. Navigate to `http://localhost:8000/control` and log in with default credentials `admin@localhost`:`admin`
   5. Create a new Organizer with any name. URLs in these instructions will assume name `ORG_NAME`
   6. Navigate to the `Customer accounts` section of `Organizer Settings` (http://localhost:8000/control/organizer/ORG_NAME/edit#tab-0-3-open) and enable `Allow customers to create accounts`. Save.
2. Choose a value for `OAUTH_PROVIDER_ID` in `.env.local`. This can be anything, but keep it short and URL-friendly.
3. Navigate to the `SSO clients` settings under the `Customer accounts` section (http://localhost:8000/control/organizer/ORG_NAME/ssoclients) and click `Create a new SSO client`
4. Fill in any application name, and the following Redirection URI: `http://localhost:3000/api/auth/oauth2/callback/{OAUTH_PROVIDER_ID}` where `{OAUTH_PROVIDER_ID}` matches whatever you have set in `.env.local`
5. Save, and copy the Client Secret displayed at the top to the `OAUTH_CLIENT_SECRET` value in `.env.local`
6. Copy the Client ID to the `OAUTH_CLIENT_ID` value in `.env.local`
7. Set the value of `OAUTH_DISCOVERY_URL` in `.env.local` to `{PRETIX_URI}/ORG_NAME/.well-known/openid-configuration` where `{PRETIX_URI}` is the URI of your Pretix instance. For local pretix as configured in step 1, this would be `http://localhost:8000`
8. Profit!

Optional: to seed admin users when OAuth is enabled, set `OAUTH_ADMIN_EMAILS` to a comma-separated list of email addresses (for example: `admin@example.org,ops@example.org`). On startup, existing matching users will be granted the admin role, and matching users will also be granted admin when they sign in via OAuth.

### Importing volunteers from Pretix

To import an event's Pretix attendees as volunteers:

1. Set `PRETIX_API_TOKEN` to a Pretix API token that can read orders.
2. Ensure each event's slug in this app matches the Pretix event slug.
3. Optionally set `PRETIX_ORGANIZER` and `PRETIX_API_BASE_URL`.
4. Optional strict filtering: set `PRETIX_REQUIRED_ITEM_IDS` to a comma-separated list of Pretix item IDs that should count as valid tickets (for example: `123,456`).

By default, organizer slug and API base URL are inferred from `OAUTH_DISCOVERY_URL`.

## Ticketing integration with Pretix

When using Pretix as an auth provider, volunteering can be restricted to ticket-holders. Enabling this requires the following environment:

```
# Ticketing integration config
TICKETING_PROVIDER=<Your TicketProvider here. Currently only supports 'pretix'>
TICKETING_SECRET=<A shared secret to protect webhook routes>

# Pretix integration configuration
PRETIX_HOST=<Your Pretix host here>
PRETIX_API_KEY=<Your Pretix API token here>
PRETIX_ORGANISER=<Your Pretix Organiser here>
```

[Create a webhook in Pretix](https://docs.pretix.eu/dev/api/webhooks.html) with Target URL `https://your-volunteer-portal-url/webhook/pretix/{TICKETING_SECRET}/` and select at least the "Order marked as Paid" and "Order canceled" events.

Each ticket belongs to its attendee email in Pretix, matched to the volunteer with that email; a ticket without an attendee email belongs to the Pretix customer account that placed the order.

By default, an event accepts any ticket (any item) for the Pretix event with the same slug, from `PRETIX_ORGANISER` (or any organiser, if unset). To accept only specific tickets, connect them in the event's settings.

## Production

### Deploying without docker (e.g. Vercel + Neon)

Migrations are run via Liquibase. For local development with Docker, Liquibase runs automatically when you start the database (`npm run db:start`).

For a hosted Postgres (e.g. Neon), run migrations with:

```bash
npm run neon:migrate
```

Ensure `POSTGRES_URL` is set in `.env.local` (e.g. `postgresql://user:password@host/dbname?sslmode=require`). The script connects to the remote database and applies any pending migrations.

**Note**: When `POSTGRES_URL` is set, it overrides individual `POSTGRES_*` environment variables (like `POSTGRES_HOST`, `POSTGRES_USER`, etc.). This is the recommended approach for Neon and other hosted Postgres services.

Then set `POSTGRES_URL` (or the individual `POSTGRES_*` vars) in your deployment (e.g. Vercel env).

### Deploying with docker

1. Create `.env.production` from `.env.example`
2. Build the production docker images: `npm run prod:build`
3. Start the database: `npm run db:start`
4. Start production docker containers: `npm run prod:up`

### Deploying to AWS Lambda (optional)

The app, [mailer](mailer), [upload cleaner](upload-cleaner) and a migration runner can run as AWS Lambda functions. Nothing here is active unless configured, so Docker deployments are unaffected:

- **Images**: each Dockerfile has a `lambda` stage (`docker build --target lambda`). The app image includes the [AWS Lambda Web Adapter](https://github.com/awslabs/aws-lambda-web-adapter), which only runs inside Lambda.
- **Secrets**: any env var can be a Parameter Store reference, `ssm:/path/to/parameter`, resolved at startup. Without references, no AWS call is made.
- **Uploads**: set `UPLOADS_BUCKET` to store uploaded images in S3 instead of on disk.
- **Mailer**: set `MAILER_FUNCTION` for the app to invoke the mailer Lambda as soon as mail is queued.
- **Migrations**: Lambda can't run Liquibase, so the `migrate` function runs [db/migrator](db/migrator), which applies the same `db/scripts` and records them in `schema_migrations` (importing Liquibase's history on first run). Run it locally with `npm run migrator:migrate`.
- **CI/CD**: [.github/workflows/build-images.yml](.github/workflows/build-images.yml) builds the images, runs migrations and updates the functions on push to `main`. It only runs when the repository variable `AWS_DEPLOY_ROLE_ARN` is set; it also needs `AWS_REGION`, the `ECR_REPOSITORY_*` and `LAMBDA_FUNCTION_*` variables. Plain settings are in [deploy/prod/env](deploy/prod/env); secrets are in `deploy/prod/env.secrets.enc`, encrypted with [SOPS](https://github.com/getsops/sops) (see [.sops.yaml](.sops.yaml)).

## Services

### [Mailer Service](mailer)

With `USE_EMAIL_QUEUE` set to `true`, email must be delivered via the [mailer service](mailer). It can be started with `npm run mailer:start`

### [Upload Cleaner Service](upload-cleaner)

Removes user uploaded files that are no longer referenced in the database. It can be started with npm run `upload-cleaner:start`
