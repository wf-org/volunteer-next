/**
 * Admin activity log: signups, cancellations, shift and role changes, and emails
 * @since 2026-12-04
 */

import metadata from '@/i18n/metadata';
import { getLogEntries } from '@/service/activity-service';
import { getEvents } from '@/service/event-service';
import { checkAuthorisation } from '@/session';
import LogFilters from '@/ui/log-filters';
import LogList from '@/ui/log-list';
import { recordToLogFilters, recordToLogPage } from '@/utils/log-filters';
import { getLogPath } from '@/utils/path';
import { Button, Flex, Heading, Text } from '@radix-ui/themes';
import { getTranslations } from 'next-intl/server';
import NextLink from 'next/link';

const PAGE_KEY = 'LogPage';

export const generateMetadata = metadata(PAGE_KEY);

export default async function LogPage({ searchParams }: PageProps<'/log'>) {
  await checkAuthorisation([{ type: 'admin' }]);

  const record = await searchParams;
  const filters = recordToLogFilters(record);
  const page = recordToLogPage(record);
  const t = await getTranslations(PAGE_KEY);
  const [{ entries, hasMore }, events] = await Promise.all([
    getLogEntries(filters, page),
    getEvents()
  ]);

  const pageHref = (target: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === 'string' && key !== 'page') {
        params.set(key, value);
      }
    }
    if (target > 1) {
      params.set('page', String(target));
    }
    return `${getLogPath()}${params.size > 0 ? `?${params.toString()}` : ''}`;
  };

  return (
    <Flex direction="column" gap="4">
      <Heading my="4">{t('title')}</Heading>
      <LogFilters events={events.map(({ id, name }) => ({ id, name }))} />
      <LogList entries={entries} />
      {(page > 1 || hasMore) && (
        <Flex gap="3" align="center" justify="center">
          {page > 1 ? (
            <Button variant="soft" asChild>
              <NextLink href={pageHref(page - 1)}>{t('newer')}</NextLink>
            </Button>
          ) : (
            <Button variant="soft" disabled>
              {t('newer')}
            </Button>
          )}
          <Text size="2" color="gray">
            {t('page', { page })}
          </Text>
          {hasMore ? (
            <Button variant="soft" asChild>
              <NextLink href={pageHref(page + 1)}>{t('older')}</NextLink>
            </Button>
          ) : (
            <Button variant="soft" disabled>
              {t('older')}
            </Button>
          )}
        </Flex>
      )}
    </Flex>
  );
}
