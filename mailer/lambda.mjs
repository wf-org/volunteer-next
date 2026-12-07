// AWS Lambda entrypoint (handler: lambda.handler), run by EventBridge Scheduler
// and started by web after it queues mail.
// Plain .mjs because the Lambda runtime only resolves .js/.mjs/.cjs handlers;
// Node 24 strips the types from the imported .ts file.
import { resolveSsmEnv } from './ssm-env.ts';

// Settings may be ssm:/... references (e.g. MAILER_SECRET); resolve them before job.ts reads
// them, once per cold start
await resolveSsmEnv();
const { RATE_LIMIT, sendQueuedEmails } = await import('./job.ts');

// Stop starting batches when less than this much of the timeout is left.
const MIN_REMAINING_MS = 30_000;

export const handler = async (_event, context) => {
  let total = 0;
  for (;;) {
    const { fetched, sent, skipped } = await sendQueuedEmails();
    total += sent;
    // A short batch means the queue is empty. A batch where nothing was sent or
    // dropped (SMTP or the web app down) would just burn retries, so leave it to
    // the next run.
    if (!RATE_LIMIT || fetched < RATE_LIMIT || sent + skipped === 0) {
      break;
    }
    if (context.getRemainingTimeInMillis() < MIN_REMAINING_MS) {
      console.log('Stopping before timeout; the next run continues.');
      break;
    }
  }
  console.log(`Sent ${total} emails.`);
};
