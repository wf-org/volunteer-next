-- Deferred emails: the queue stores which template to build and its parameters, and the
-- mailer has the web app build the email when it is due, so it reflects current data.
ALTER TABLE "email"
ALTER COLUMN "subject" DROP NOT NULL,
ALTER COLUMN "body" DROP NOT NULL,
ADD COLUMN "template" text,
ADD COLUMN "params" jsonb;

ALTER TABLE "email"
ADD CONSTRAINT "email_content_or_template"
    CHECK (("subject" IS NOT NULL AND "body" IS NOT NULL) OR "template" IS NOT NULL);
