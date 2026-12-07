/**
 * List of activity log entries, newest first. Client-side so times show in the viewer's
 * own time zone.
 * @since 2026-12-04
 */

'use client';

import { Badge, Card, Flex, Text } from '@radix-ui/themes';
import { useTranslations } from 'next-intl';
import { getRecordChanges, type FieldChange } from '@/utils/record-diff';
import { getShiftChanges, type ShiftChange } from '@/utils/shift-diff';

interface Props {
  entries: LogEntry[];
}

const CATEGORY_COLOURS = {
  signup: 'green',
  shift: 'blue',
  role: 'purple',
  event: 'cyan',
  team: 'teal',
  qualification: 'amber',
  email: 'orange'
} as const satisfies Record<ActivityCategory, string>;

/** Entries whose details hold a list of changed fields (record-diff.ts) */
const RECORD_UPDATES: LogEntryType[] = ['event.updated', 'team.updated', 'qualification.updated'];

/** Changed fields shown with old and new values; any other field just says it changed */
const VALUE_FIELDS = new Set([
  'name',
  'slug',
  'startDate',
  'endDate',
  'timeFormat',
  'requiredVolunteerHours',
  'contactAddress',
  'team'
]);

const getCategory = (type: LogEntryType): ActivityCategory => {
  if (type.startsWith('email.')) return 'email';
  if (type.startsWith('role.')) return 'role';
  if (type.startsWith('event.')) return 'event';
  if (type.startsWith('team.')) return 'team';
  if (type.startsWith('qualification.')) return 'qualification';
  if (type === 'shift.volunteer_added' || type === 'shift.volunteer_removed') return 'signup';
  return 'shift';
};

const formatTime = (at: Date | string) =>
  new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** A stored YYYY-MM-DD date in the viewer's locale; older "day N" labels as they are */
const formatDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day)
    ? new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
      })
    : day;

export default function LogList({ entries }: Props) {
  const t = useTranslations('LogList');

  const describeChange = (change: ShiftChange): string => {
    switch (change.field) {
      case 'title':
        return t('change.title', { from: change.from, to: change.to });
      case 'description':
        return t('change.description');
      case 'eventDay':
        return t('change.eventDay', { from: formatDay(change.from), to: formatDay(change.to) });
      case 'startTime':
        return t('change.startTime', { from: change.from, to: change.to });
      case 'durationHours':
      case 'minVolunteers':
      case 'maxVolunteers':
        return t(`change.${change.field}`, { from: change.from, to: change.to });
      case 'volunteerHours':
        return t('change.volunteerHours', {
          from: change.from ?? t('change.default'),
          to: change.to ?? t('change.default')
        });
      case 'isActive':
        return t(change.to ? 'change.activated' : 'change.deactivated');
      case 'requirements':
        return [
          change.added.length > 0 ? t('change.requires', { names: change.added.join(', ') }) : '',
          change.removed.length > 0
            ? t('change.noLongerRequires', { names: change.removed.join(', ') })
            : ''
        ]
          .filter(Boolean)
          .join(' · ');
    }
    return '';
  };

  const describeFieldChange = ({ field, from, to }: FieldChange): string => {
    if (!VALUE_FIELDS.has(field)) {
      return t('change.fieldChanged', { field: t(`field.${field}`) });
    }
    const show = (value: FieldChange['from']) =>
      value === null || value === undefined
        ? t('change.none')
        : field === 'startDate' || field === 'endDate'
          ? formatDay(String(value))
          : String(value);
    return t('change.field', { field: t(`field.${field}`), from: show(from), to: show(to) });
  };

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
    const event =
      (entry.details.eventName as string | undefined) ?? entry.eventName ?? t('unknownEvent');
    const team = entry.details.teamName ?? t('unknownTeam');
    const qualificationName =
      (entry.details.qualificationName as string | undefined) ?? t('unknownQualification');
    const qualification = entry.details.teamName
      ? t('shiftWithTeam', { shift: qualificationName, team: entry.details.teamName })
      : qualificationName;
    const count = (key: string) => Number(entry.details[key] ?? 0);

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
        return entry.details.via === 'event.updated'
          ? t('roleRemovedByEventSave', { actor, user, role })
          : t('roleRemoved', { actor, user, role });
      case 'event.created':
        return t('eventCreated', { actor, event });
      case 'event.updated':
        return t('eventUpdated', { actor, event });
      case 'event.deleted':
        return t('eventDeleted', { actor, event });
      case 'event.archived':
        return t('eventArchived', { actor, event });
      case 'event.unarchived':
        return t('eventUnarchived', { actor, event });
      case 'team.created':
        return t('teamCreated', { actor, team });
      case 'team.updated':
        return t('teamUpdated', { actor, team });
      case 'team.deleted':
        return t('teamDeleted', {
          actor,
          team,
          shiftCount: count('shiftCount'),
          signupCount: count('signupCount')
        });
      case 'qualification.created':
        return t('qualificationCreated', { actor, qualification });
      case 'qualification.updated':
        return t('qualificationUpdated', { actor, qualification });
      case 'qualification.deleted':
        return t('qualificationDeleted', {
          actor,
          qualification,
          shiftCount: count('shiftCount'),
          holderCount: count('holderCount')
        });
      case 'qualification.granted':
        return t('qualificationGranted', { actor, user, qualification });
      case 'qualification.revoked':
        return t('qualificationRevoked', { actor, user, qualification });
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

  /** The list of what an edit changed, or nothing */
  const describeChanges = (entry: LogEntry): string | null => {
    if (entry.type === 'shift.updated') {
      const changes = getShiftChanges(entry.details);
      return changes.length > 0 ? changes.map(describeChange).join(' · ') : null;
    }
    if (RECORD_UPDATES.includes(entry.type)) {
      const changes = getRecordChanges(entry.details);
      return changes.length > 0 ? changes.map(describeFieldChange).join(' · ') : null;
    }
    return null;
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
                  {describeChanges(entry) && (
                    <Text size="1" color="gray">
                      {describeChanges(entry)}
                    </Text>
                  )}
                </Flex>
              </Card>
            </li>
          );
        })}
      </ol>
    </Flex>
  );
}
