import metadata from '@/i18n/metadata';
import { Heading, Flex, Button, Text, Badge, Card } from '@radix-ui/themes';
import { getTranslations } from 'next-intl/server';
import { checkAuthorisation, currentUser, getCurrentEvent } from '@/session';
import { getFilteredUsers } from '@/service/user-service';
import { markUserAsDeleted, undeleteUser } from '@/service/user-service';
import { revalidatePath } from 'next/cache';
import {
  getCreateUserPath,
  getEditUserPath,
  getUserApiPath,
  getUsersDashboardPath
} from '@/utils/path';
import VolunteerList from '@/ui/volunteer-list';
import { usersToVolunteers } from '@/lib/volunteer';
import { EnvelopeClosedIcon, Pencil1Icon, PlusIcon, Share2Icon } from '@radix-ui/react-icons';
import DeleteButton from '@/ui/delete-button';
import { recordToUserFilters } from '@/utils/user-filters';
import { getPermissionsProfile } from '@/utils/permissions';
import NextLink from 'next/link';
import { getHoursForVolunteers, getShiftsForVolunteers } from '@/service/shift-service';
import { getTeamsForEvent } from '@/service/team-service';
import SendEmailButton from '@/ui/send-email-button';
import { getNotifyVolunteersAction } from '@/lib/email';
import ImportVolunteersButton from '@/ui/import-volunteers-button';
import { getEvents } from '@/service/event-service';

const PAGE_KEY = 'UsersDashboardPage';
export const generateMetadata = metadata(PAGE_KEY);

export default async function UsersDashboardPage({ searchParams }: PageProps<'/user'>) {
  await checkAuthorisation([{ type: 'admin' }, { type: 'organiser' }]);
  const resolvedSearchParams = await searchParams;
  const editors: UserRole[] = [{ type: 'admin' }];
  const canEdit = await checkAuthorisation(editors, true);
  const permissionsProfile = getPermissionsProfile(await currentUser());
  const t = await getTranslations(PAGE_KEY);
  const filters = recordToUserFilters(resolvedSearchParams);
  const event = await getCurrentEvent();
  const events = await getEvents();
  // Hours are shown and filtered for the selected event, falling back to the current event
  const hoursEvent = (filters.eventId && events.find((e) => e.id === filters.eventId)) || event;
  const users = await getFilteredUsers(filters, permissionsProfile, event?.id);
  const volunteers = usersToVolunteers(users, permissionsProfile);
  const withFilters: (keyof UserFilters)[] = [
    'searchQuery',
    'roleType',
    'eventId',
    'cancelledTicket',
    'eventHours'
  ];
  if ((hoursEvent?.requiredVolunteerHours ?? 0) > 0) {
    withFilters.push('belowMinimumHours');
  }
  if (canEdit) {
    withFilters.push('showDeleted');
  }

  // Bulk email goes to the filtered list; only admins and organisers of the event may send it
  const emailers: UserRoleMatchCriteria[] = [{ type: 'admin' }];
  if (hoursEvent) {
    emailers.push({ type: 'organiser', eventId: hoursEvent.id });
  }
  const canEmail = Boolean(hoursEvent) && (await checkAuthorisation(emailers, true));
  const deletedUserIds = new Set(users.filter((u) => u.deletedAt).map((u) => u.id));
  const emailableVolunteers = canEmail
    ? volunteers.filter((v) => v.email && !deletedUserIds.has(v.id))
    : [];

  const handleNotify = async (customisation: EmailCustomisation): Promise<SendEmailResult> => {
    'use server';
    await checkAuthorisation(emailers);
    if (!hoursEvent) {
      return { status: 'failed', error: 'No event selected' };
    }
    const [shiftsByVolunteerId, teams] = customisation.includeShifts
      ? await Promise.all([
          getShiftsForVolunteers(
            emailableVolunteers.map((v) => v.id),
            { event: hoursEvent }
          ),
          getTeamsForEvent(hoursEvent.id)
        ])
      : [{}, []];
    return getNotifyVolunteersAction({
      volunteers: emailableVolunteers,
      shiftsByVolunteerId,
      event: hoursEvent,
      teams,
      acceptedRoles: emailers
    })(customisation);
  };

  const handleDeleteUser = async (userId: string) => {
    'use server';
    await checkAuthorisation(editors);
    await markUserAsDeleted(userId);
    revalidatePath(getUsersDashboardPath());
  };

  const handleUndeleteUser = async (userId: string) => {
    'use server';
    await checkAuthorisation(editors);
    await undeleteUser(userId);
    revalidatePath(getUsersDashboardPath());
  };

  const itemActions: Record<UserId, React.ReactNode> = {};
  if (canEdit) {
    for (const user of users) {
      itemActions[user.id] = (
        <Flex gap="2">
          <Button variant="outline" asChild>
            <NextLink href={getEditUserPath(user.id)}>
              <Pencil1Icon />
            </NextLink>
          </Button>
          {user.deletedAt ? (
            <Button
              variant="outline"
              color="green"
              onClick={handleUndeleteUser.bind(null, user.id)}
            >
              {t('undelete')}
            </Button>
          ) : (
            <DeleteButton
              title={t('confirmDeletion')}
              description={t('confirmDeleteText', { userName: user.name })}
              onDelete={handleDeleteUser.bind(null, user.id)}
            />
          )}
        </Flex>
      );
    }
  }

  const itemContent: Record<UserId, React.ReactNode> = {};
  if ((filters.eventHours !== undefined || filters.belowMinimumHours) && hoursEvent) {
    const hours = await getHoursForVolunteers(
      hoursEvent.id,
      volunteers.map((v) => v.id)
    );
    for (const volunteer of volunteers) {
      itemContent[volunteer.id] = (
        <Badge variant="soft" color="blue">
          <Text>{t('hoursLabel')}:</Text>
          <Text>{hours[volunteer.id] ?? 0}</Text>
        </Badge>
      );
    }
  }

  const getValue = (key: string): string | undefined => {
    const value = resolvedSearchParams[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const importStatus = getValue('importStatus');
  const attendeeCount = Number(getValue('attendeeCount') ?? 0);
  const createdCount = Number(getValue('createdCount') ?? 0);
  const updatedCount = Number(getValue('updatedCount') ?? 0);
  const undeletedCount = Number(getValue('undeletedCount') ?? 0);
  const cancelledCount = Number(getValue('cancelledCount') ?? 0);

  return (
    <Flex direction="column" gap="4">
      <Heading my="4" as="h1" align="center">
        {t('title')}
      </Heading>
      {importStatus === 'success' && (
        <Card
          style={
            {
              '--card-background-color': 'var(--green-3)',
              borderColor: 'var(--green-8)'
            } as React.CSSProperties
          }
        >
          <Flex direction="column" gap="1">
            <Text weight="bold">{t('importVolunteersSuccessTitle')}</Text>
            <Text>
              {t('importVolunteersSuccessMessage', {
                attendeeCount,
                createdCount,
                updatedCount,
                undeletedCount,
                cancelledCount
              })}
            </Text>
          </Flex>
        </Card>
      )}
      {importStatus === 'failure' && (
        <Card
          style={
            {
              '--card-background-color': 'var(--red-3)',
              borderColor: 'var(--red-8)'
            } as React.CSSProperties
          }
        >
          <Flex direction="column" gap="1">
            <Text weight="bold">{t('importVolunteersFailureTitle')}</Text>
            <Text>{t('importVolunteersFailureMessage')}</Text>
          </Flex>
        </Card>
      )}
      <Flex gap="2" mb="4">
        {canEdit && (
          <Button variant="soft" asChild>
            <NextLink href={getCreateUserPath()}>
              <PlusIcon /> {t('createUser')}
            </NextLink>
          </Button>
        )}
        {canEdit && <ImportVolunteersButton />}
        <Button variant="soft" asChild>
          <NextLink
            href={getUserApiPath(filters, { format: 'csv' })}
            prefetch={false}
            target="_blank"
            rel="noopener"
            data-umami-event="Export event volunteers"
          >
            <Share2Icon />
            {t('export')}
          </NextLink>
        </Button>
        {canEmail && hoursEvent && (
          <SendEmailButton
            variant="soft"
            successMessage={t('emailSuccessMessage')}
            successTitle={t('emailSuccessTitle')}
            failureMessage={t('emailFailureMessage')}
            failureTitle={t('emailFailureTitle')}
            customisable
            numEmails={emailableVolunteers.length}
            emailContext={t('emailContext', { eventName: hoursEvent.name })}
            sendEmail={handleNotify}
            data-umami-event="Email filtered volunteers"
          >
            <EnvelopeClosedIcon />
            {t('emailVolunteers')}
          </SendEmailButton>
        )}
      </Flex>
      <VolunteerList
        volunteers={volunteers}
        withFilters={withFilters}
        events={events.map(({ id, name }) => ({ id, name }))}
        itemActions={itemActions}
        itemContent={itemContent}
      />
    </Flex>
  );
}
