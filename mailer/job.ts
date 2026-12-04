import { createTransport } from 'nodemailer';
import { htmlToText } from 'html-to-text';
import { Pool } from 'pg';
import fs from 'fs';
import path from 'path';

const readSecret = (name: string, defaultValue?: string): string => {
  const secretPath = path.join('/run/secrets', name);
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf-8').trimEnd();
  }
  return process.env[name] || defaultValue || '';
};

export const RATE_LIMIT = Number(process.env.RATE_LIMIT) || 100; // emails per batch
const POSTGRES_HOST = process.env.POSTGRES_HOST || 'localhost';
const POSTGRES_USER = process.env.POSTGRES_USER || 'postgres';
const POSTGRES_PASSWORD = readSecret('POSTGRES_PASSWORD', 'example');
const POSTGRES_DB = process.env.POSTGRES_DB || 'postgres';
const POSTGRES_PORT = Number(process.env.POSTGRES_PORT) || 5432;
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.example.com';
const SMTP_USER = process.env.SMTP_USER || 'smtp_user';
const SMTP_PASSWORD = readSecret('SMTP_PASSWORD', 'smtp_password');
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const SMTP_SECURE = process.env.SMTP_SECURE === 'true';
const SMTP_FROM = process.env.SMTP_FROM ?? SMTP_USER ?? 'noreply@localhost';
const FAKE_SEND = process.env.FAKE_SEND === 'true';
const MAX_RETRIES = Number(process.env.MAX_RETRIES) || 3;
// Web app that builds deferred emails (rows queued with a template instead of a body)
const WEB_URL = process.env.WEB_URL?.replace(/\/+$/, '');
const MAILER_SECRET = readSecret('MAILER_SECRET');
const RENDER_TIMEOUT_MS = 15_000;

console.log(`Connecting to PostgreSQL at ${POSTGRES_HOST}:${POSTGRES_PORT} as ${POSTGRES_USER}...`);

const pool = new Pool({
  host: POSTGRES_HOST,
  user: POSTGRES_USER,
  password: POSTGRES_PASSWORD,
  database: POSTGRES_DB,
  port: POSTGRES_PORT,
  // One query at a time; on Lambda, one connection per instance
  max: 1
});

console.log(
  `Setting up SMTP transporter for ${SMTP_HOST}:${SMTP_PORT} (secure: ${SMTP_SECURE})...`
);

const smtp = createTransport({
  host: SMTP_HOST,
  port: SMTP_PORT,
  secure: SMTP_SECURE,
  auth: { user: SMTP_USER, pass: SMTP_PASSWORD }
});

export type BatchResult = { fetched: number; sent: number; skipped: number };

type QueuedEmail = {
  id: string;
  to: string;
  subject: string | null;
  body: string | null;
  template: string | null;
  params: unknown;
};

type EmailContent = { to: string; subject: string; body: string };

/**
 * Has the web app build a deferred email from current data
 * @returns The email to send, or null if there is nothing to send any more
 * @throws If the web app can't be reached or refuses
 */
const renderDeferredEmail = async (
  template: string,
  params: unknown
): Promise<EmailContent | null> => {
  if (!WEB_URL || !MAILER_SECRET) {
    throw new Error('WEB_URL and MAILER_SECRET must be set to send deferred emails');
  }
  const response = await fetch(`${WEB_URL}/api/email/render`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${MAILER_SECRET}`
    },
    body: JSON.stringify({ template, params }),
    signal: AbortSignal.timeout(RENDER_TIMEOUT_MS)
  });
  if (response.status === 204) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Render failed with HTTP ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as EmailContent;
};

/**
 * The content to send for a queued email: as stored, or built now if it was deferred
 * @returns The content, or null if a deferred email no longer has anything to send
 */
const getContent = async (row: QueuedEmail): Promise<EmailContent | null> =>
  row.template
    ? renderDeferredEmail(row.template, row.params)
    : { to: row.to, subject: row.subject!, body: row.body! };

/**
 * Sends one batch of up to RATE_LIMIT queued emails
 * @returns How many emails were taken from the queue and how many were sent
 */
export const sendQueuedEmails = async (): Promise<BatchResult> => {
  const client = await pool.connect();
  const values = [MAX_RETRIES];
  if (RATE_LIMIT) {
    values.push(RATE_LIMIT);
  }
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `
        SELECT "id", "to", "subject", "body", "template", "params"
        FROM email
        WHERE
          "retries" < $1 AND
          "sentAt" IS NULL AND
          ("sendAfter" IS NULL OR "sendAfter" <= NOW())
        ORDER BY "createdAt" ASC
        ${RATE_LIMIT ? 'LIMIT $2' : ''}
        FOR UPDATE SKIP LOCKED
      `,
      values
    );
    const sentIds: string[] = [];
    const skippedIds: string[] = [];
    const failedIds: string[] = [];
    for (const row of result.rows as QueuedEmail[]) {
      try {
        const content = await getContent(row);
        if (!content) {
          skippedIds.push(row.id);
          continue;
        }
        const { to, subject, body } = content;
        if (FAKE_SEND) {
          console.log(`to: ${to} [${subject}] :: ${body}`);
        } else {
          await smtp.sendMail({
            from: SMTP_FROM,
            to,
            subject,
            html: body,
            text: htmlToText(body)
          });
        }
        if (row.template) {
          // Keep what was actually sent, for the record
          await client.query(
            `UPDATE email SET "to" = $2, "subject" = $3, "body" = $4 WHERE id = $1`,
            [row.id, to, subject, body]
          );
        }
        sentIds.push(row.id);
      } catch (error) {
        console.error(`Failed to send email ${row.id}:`, error);
        failedIds.push(row.id);
      }
    }
    if (sentIds.length > 0) {
      const result = await client.query(
        `
          UPDATE email
          SET "sentAt" = NOW()
          WHERE id = ANY($1::uuid[])
        `,
        [sentIds]
      );
      console.log(`Marked ${result.rowCount} emails as sent.`);
    }
    if (skippedIds.length > 0) {
      // Deferred emails with nothing left to say (e.g. every shift was cancelled). Noted in
      // the activity log, as the row itself goes.
      await client.query(
        `
          INSERT INTO activity_log ("type", "userId", "eventId", "details")
          SELECT
            'email.dropped',
            "params"->>'userId',
            ("params"->>'eventId')::uuid,
            jsonb_build_object('template', "template", 'to', "to")
          FROM email
          WHERE id = ANY($1::uuid[])
        `,
        [skippedIds]
      );
      const result = await client.query(`DELETE FROM email WHERE id = ANY($1::uuid[])`, [
        skippedIds
      ]);
      console.log(`Dropped ${result.rowCount} emails with nothing to send.`);
    }
    if (failedIds.length > 0) {
      const result = await client.query(
        `
          UPDATE email
          SET retries = retries + 1
          WHERE id = ANY($1::uuid[])
        `,
        [failedIds]
      );
      console.log(`Marked ${result.rowCount} emails as failed.`);
    }
    await client.query('COMMIT');
    return { fetched: result.rows.length, sent: sentIds.length, skipped: skippedIds.length };
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error processing emails:', error);
    return { fetched: 0, sent: 0, skipped: 0 };
  } finally {
    client.release();
  }
};
