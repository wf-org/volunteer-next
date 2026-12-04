/**
 * Service for managing the email queue
 * @since 2026-03-31
 * @author Michael Townsend <@continuities>
 */

import pool from '@/db';

/** An email queued with its content already built */
type RenderedEmail = { subject: string; body: string };

/**
 * An email queued with only its template and parameters; the mailer has the web app build
 * it when it is due (see /api/email/render), so it shows the data as it is then.
 */
type DeferredEmail = { template: DeferredTemplate; params: DeferredTemplateParams };

/**
 * Queues an email to be sent later. If a key is provided and an unsent email with the same key
 * already exists, it is replaced instead of a second one being queued.
 * @param email - The email to queue: recipient, optional key and sendAfter, and either its
 *   subject and body or a deferred template and params
 * @returns A promise that resolves when the email has been queued
 */
export const queueEmail = async (
  email: { key?: string; to: string; sendAfter?: Date } & (RenderedEmail | DeferredEmail)
): Promise<void> => {
  const isDeferred = 'template' in email;
  await pool.query(
    `
    INSERT INTO "email" ("key", "to", "subject", "body", "template", "params", "sendAfter")
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT ("key") WHERE "sentAt" IS NULL
    DO UPDATE SET
      "to" = EXCLUDED."to",
      "subject" = EXCLUDED."subject",
      "body" = EXCLUDED."body",
      "template" = EXCLUDED."template",
      "params" = EXCLUDED."params",
      "sendAfter" = EXCLUDED."sendAfter",
      "createdAt" = CURRENT_TIMESTAMP,
      -- New content gets a fresh set of attempts; otherwise a row that already
      -- failed MAX_RETRIES times would swallow every later email for this key
      "retries" = 0
    `,
    [
      email.key ?? null,
      email.to,
      isDeferred ? null : email.subject,
      isDeferred ? null : email.body,
      isDeferred ? email.template : null,
      isDeferred ? JSON.stringify(email.params) : null,
      email.sendAfter ?? null
    ]
  );
};
