# volunteer-next/mailer

A simple mail service for delivering email from a database queue.

## Environment

The service requires the following environment variables:

| Variable          | Description                                           | Default                          |
| ----------------- | ----------------------------------------------------- | -------------------------------- |
| CRON_SCHEDULE     | Mailer schedule in crontab syntax                     | 0 \* \* \* \*                    |
| RATE_LIMIT        | Max number of mails to process per tick               | 100                              |
| POSTGRES_HOST     | Postgres host for the mail queue                      | localhost                        |
| POSTGRES_USER     | Postgres user for the mail queue                      | postgres                         |
| POSTGRES_PASSWORD | Postgres password for the mail queue                  | example                          |
| POSTGRES_DB       | Postgres database for the mail queue                  | postgres                         |
| POSTGRES_PORT     | Postgres port for the mail queue                      | 5432                             |
| SMTP_HOST         | Host for the SMTP mailserver                          | smtp.example.com                 |
| SMTP_USER         | User for the SMTP mailserver                          | smtp_user                        |
| SMTP_PASSWORD     | Password for the SMTP mailserver                      | smtp_password                    |
| SMTP_PORT         | Port for the SMTP mailserver                          | 587                              |
| SMTP_SECURE       | Set to 'true' if using SMTP port 465                  | false                            |
| SMTP_FROM         | Address to send mail from                             | SMTP_USER \|\| noreply@localhost |
| FAKE_SEND         | Debug flag to log instead of actually sending email   | false                            |
| MAX_RETRIES       | Maximum retry attemps for failed emails               | 3                                |
| WEB_URL           | Base URL of the web app, which builds deferred emails | (none; deferred emails fail)     |
| MAILER_SECRET     | Shared secret for the web app's `/api/email/render`   | (none; deferred emails fail)     |

Any variable can instead be a Parameter Store reference, `ssm:/path/to/parameter` (e.g. `MAILER_SECRET=ssm:/volunteer-next/MAILER_SECRET`). The mailer resolves them once at startup, before reading its settings, and fails to start if one is missing. This needs `ssm:GetParameters` on the parameters and `kms:Decrypt` on the key of any SecureString. Without references, no AWS call is made.

## Running

- **docker compose**: the default image stage (`runner`) runs `index.ts`, which sends one batch of `RATE_LIMIT` emails on each `CRON_SCHEDULE` tick.
- **AWS Lambda**: the `lambda` stage (`docker build --target lambda`) runs `lambda.handler`, which sends batches of `RATE_LIMIT` until the queue is empty, a batch sends nothing, or less than 30 seconds of the function timeout remain. EventBridge Scheduler and the web app (`MAILER_FUNCTION`) invoke it, so `CRON_SCHEDULE` is unused.

## Deferred emails

Some emails (shift confirmations) are queued with a `template` and `params` instead of a `subject` and `body`, so they show the data as it is when they are sent. For those rows the mailer POSTs `{ template, params }` to `${WEB_URL}/api/email/render` with `Authorization: Bearer ${MAILER_SECRET}`. A 200 gives `{ to, subject, body }`, which is sent and saved on the row; a 204 means there is nothing to send any more (e.g. every shift was cancelled), and the row is deleted. Any other response counts as a failed attempt and is retried, up to `MAX_RETRIES`. The web app must have the same `MAILER_SECRET`.
