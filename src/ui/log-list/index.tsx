/**
 * List of activity log entries, newest first. Client-side so times show in the viewer's
 * own time zone.
 * @since 2026-12-04
 */

'use client';

import { Badge, Card, Flex, Text } from '@radix-ui/themes';
import { useTranslations } from 'next-intl';

interface Props {
  entries: LogEntry[];
}

const CATEGORY_COLOURS = {
  signup: 'green',
  shift: 'blue',
  role: 'purple',
  email: 'orange'
} as const;

const getCategory = (type: LogEntryType): ActivityCategory => {
  if (type.startsWith('email.')) return 'email';
  if (type.startsWith('role.')) return 'role';
  if (type === 'shift.volunteer_added' || type === 'shift.volunteer_removed') return 'signup';
  return 'shift';
};

const formatTime = (at: Date | string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export default function LogList({ entries }: Props) {
  const t = useTranslations('LogList');

  const describe = (entry: LogEntry): string => {
    const actor = entry.actorId ? (entry.actorName ?? t('unknownUser')) : t('system');
    const user = entry.userName ?? t('unknownUser');
    const shift = entry.details.shiftTitle
      ? entry.details.teamName
        ? t('shiftWithTeam', { shift: entry.details.shiftTitle, team: entry.details.teamName })
        : entry.details.shiftTitle
      : t('unknownShift');
    const role = entry.details.role
      ? entry.details.role.type === 'team-lead'
        ? t('roleTeamLead', { team: entry.details.teamName ?? t('unknownTeam') })
        : t(entry.details.role.type === 'admin' ? 'roleAdmin' : 'roleOrganiser')
      : t('unknownRole');
    const isSelf = entry.actorId !== undefined && entry.actorId === entry.userId;
    const by = !entry.actorId ? 'System' : isSelf ? 'Self' : 'Other';
    const to = entry.email?.to ?? (entry.details.to as string | undefined) ?? t('unknownRecipient');
    const subject =
      entry.email?.subject ?? entry.email?.template ?? (entry.details.template as string) ?? '';

    switch (entry.type) {
      case 'shift.volunteer_added':
        return t(`volunteerAdded${by}`, { actor, user, shift });
      case 'shift.volunteer_removed':
        return t(`volunteerRemoved${by}`, { actor, user, shift });
      case 'shift.created':
        return t('shiftCreated', { actor, shift });
      case 'shift.updated':
        return typeof entry.details.previousTitle === 'string'
          ? t('shiftRenamed', { actor, shift, previous: entry.details.previousTitle })
          : t('shiftUpdated', { actor, shift });
      case 'shift.deleted':
        return t('shiftDeleted', { actor, shift });
      case 'role.added':
        return t('roleAdded', { actor, user, role });
      case 'role.removed':
        return t('roleRemoved', { actor, user, role });
      case 'email.sent':
        return t('emailSent', { to, subject });
      case 'email.pending':
        return typeof entry.details.sendAfter === 'string'
          ? t('emailScheduled', { to, subject, time: formatTime(entry.details.sendAfter) })
          : t('emailPending', { to, subject });
      case 'email.failed':
        return t('emailFailed', { to, subject, count: entry.email?.retries ?? 0 });
      case 'email.dropped':
        return t('emailDropped', { to, subject });
    }
  };

  if (entries.length === 0) {
    return (
      <Card>
        <Text>{t('empty')}</Text>
      </Card>
    );
  }

  return (
    <Flex direction="column" gap="2" asChild>
      <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {entries.map((entry) => {
          const category = getCategory(entry.type);
          return (
            <li key={entry.id}>
              <Card>
                <Flex direction="column" gap="1">
                  <Flex gap="2" align="center" wrap="wrap">
                    <Badge color={CATEGORY_COLOURS[category]}>{t(`category.${category}`)}</Badge>
                    <Text size="1" color="gray" asChild>
                      <time dateTime={new Date(entry.at).toISOString()}>
                        {formatTime(entry.at)}
                      </time>
                    </Text>
                    {entry.eventName && (
                      <Text size="1" color="gray">
                        {entry.eventName}
                      </Text>
                    )}
                  </Flex>
                  <Text size="2">{describe(entry)}</Text>
                </Flex>
              </Card>
            </li>
          );
        })}
      </ol>
    </Flex>
  );
}
