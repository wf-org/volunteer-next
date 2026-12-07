import cron from 'node-cron';
import { resolveSsmEnv } from './ssm-env.ts';

// Settings may be ssm:/... references; resolve them before job.ts reads them
await resolveSsmEnv();
const { RATE_LIMIT, sendQueuedEmails } = await import('./job.ts');

const CRON_SCHEDULE = process.env.CRON_SCHEDULE || '0 * * * *';

console.log(
  `Mailer service started with schedule: ${CRON_SCHEDULE} and rate limit: ${RATE_LIMIT || 'none'}`
);

console.log('Starting scheduled task...');

cron.schedule(CRON_SCHEDULE, async () => {
  await sendQueuedEmails();
});
