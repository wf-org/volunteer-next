/**
 * Filters for the admin activity log: search, category, event and date range
 * @since 2026-12-04
 */

'use client';

import { Flex, Button, Select, Text, TextField } from '@radix-ui/themes';
import { useSearchParams, usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useDebouncedCallback } from 'use-debounce';
import SearchBar from '../search-bar';
import { paramsToLogFilters } from '@/utils/log-filters';

const ALL = 'all';
const FILTER_KEYS: (keyof LogFilters)[] = ['category', 'eventId', 'searchQuery', 'from', 'to'];

interface Props {
  events: Pick<EventInfo, 'id' | 'name'>[];
}

export default function LogFilters({ events }: Props) {
  const t = useTranslations('LogFilters');
  const searchParams = useSearchParams();
  const currentFilters = paramsToLogFilters(searchParams);
  const [searchQuery, setSearchQuery] = useState(currentFilters.searchQuery || '');
  const pathname = usePathname();
  const { replace } = useRouter();

  useEffect(() => {
    setSearchQuery(currentFilters.searchQuery || '');
  }, [currentFilters.searchQuery]);

  const navigate = (params: URLSearchParams) => {
    // Any change of filter starts again from the first page
    params.delete('page');
    replace(`${pathname}${params.size > 0 ? `?${params.toString()}` : ''}`);
  };

  const onFilterChange = (filter: keyof LogFilters, value: string | undefined) => {
    const params = new URLSearchParams(searchParams);
    if (value) {
      params.set(filter, value);
    } else {
      params.delete(filter);
    }
    navigate(params);
  };

  const debouncedSearchQueryChange = useDebouncedCallback((value: string) => {
    onFilterChange('searchQuery', value || undefined);
  }, 500);

  const onClearFilters = () => {
    const params = new URLSearchParams(searchParams);
    for (const filter of FILTER_KEYS) {
      params.delete(filter);
    }
    setSearchQuery('');
    navigate(params);
  };

  return (
    <Flex direction="column" gap="3">
      <SearchBar
        value={searchQuery}
        onChange={(value) => {
          setSearchQuery(value);
          debouncedSearchQueryChange(value);
        }}
      />
      <Flex gap="3" wrap="wrap" align="end">
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" id="log-filter-category">
            {t('category')}
          </Text>
          <Select.Root
            value={currentFilters.category ?? ALL}
            onValueChange={(value) => onFilterChange('category', value === ALL ? undefined : value)}
          >
            <Select.Trigger aria-labelledby="log-filter-category" />
            <Select.Content>
              <Select.Item value={ALL}>{t('allCategories')}</Select.Item>
              <Select.Item value="signup">{t('signup')}</Select.Item>
              <Select.Item value="shift">{t('shift')}</Select.Item>
              <Select.Item value="role">{t('role')}</Select.Item>
              <Select.Item value="event">{t('eventCategory')}</Select.Item>
              <Select.Item value="team">{t('team')}</Select.Item>
              <Select.Item value="qualification">{t('qualification')}</Select.Item>
              <Select.Item value="email">{t('email')}</Select.Item>
            </Select.Content>
          </Select.Root>
        </Flex>
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" id="log-filter-event">
            {t('event')}
          </Text>
          <Select.Root
            value={currentFilters.eventId ?? ALL}
            onValueChange={(value) => onFilterChange('eventId', value === ALL ? undefined : value)}
          >
            <Select.Trigger aria-labelledby="log-filter-event" />
            <Select.Content>
              <Select.Item value={ALL}>{t('allEvents')}</Select.Item>
              {events.map((event) => (
                <Select.Item key={event.id} value={event.id}>
                  {event.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </Flex>
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" htmlFor="log-filter-from">
            {t('from')}
          </Text>
          <TextField.Root
            id="log-filter-from"
            type="date"
            value={currentFilters.from ?? ''}
            max={currentFilters.to}
            onChange={(e) => onFilterChange('from', e.target.value || undefined)}
          />
        </Flex>
        <Flex direction="column" gap="1">
          <Text as="label" size="1" color="gray" htmlFor="log-filter-to">
            {t('to')}
          </Text>
          <TextField.Root
            id="log-filter-to"
            type="date"
            value={currentFilters.to ?? ''}
            min={currentFilters.from}
            onChange={(e) => onFilterChange('to', e.target.value || undefined)}
          />
        </Flex>
        <Button variant="outline" color="blue" onClick={onClearFilters}>
          {t('clear')}
        </Button>
      </Flex>
    </Flex>
  );
}
