import { inTransaction } from '@/db';
import metadata from '@/i18n/metadata';
import { sendUserShiftEmail } from '@/lib/email';
import { getDeleteShiftAction, getSaveShiftAction } from '@/lib/shifts';
import { hasValidPretixTicketForEvent, isPretixTicketCheckEnabled } from '@/lib/pretix-ticket';
import {
  getQualificationsForEvent,
  getQualificationsForUser
} from '@/service/qualification-service';
import {
  getFilteredShiftsForEvent,
  addVolunteerToShift,
  removeVolunteerFromShift,
  getShiftsForVolunteer,
  getShiftById,
  getOverlappingShiftsForVolunteer,
  getShiftLock,
  getShiftSignupCount,
  getVolunteerSignupLock
} from '@/service/shift-service';
import { getTeamBySlug, getTeamsForEvent } from '@/service/team-service';
import { getVolunteersForShifts } from '@/service/user-service';
import {
  checkAuthorisation,
  currentUser,
  getCurrentEvent,
  getCurrentEventOrRedirect
} from '@/session';
import ShiftList from '@/ui/shift-list';
import { hasEventStarted, hasShiftStarted } from '@/utils/date';
import { formatShiftWhen } from '@/utils/datetime';
import { getTeamShiftsApiPath, getTeamShiftsPath } from '@/utils/path';
import {
  canCancelShiftSignup,
  canSignupForShift,
  canViewShift,
  filterVisibleShifts,
  getPermissionsProfile
} from '@/utils/permissions';
import { recordToShiftFilters } from '@/utils/shift-filters';
import { Card, Flex, Heading, Text } from '@radix-ui/themes';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { notFound, unauthorized } from 'next/navigation';

const PAGE_KEY = 'TeamPage.ShiftsTab';

/** A signup refused for a reason the volunteer should be told about (thrown to roll back) */
class SignupRejectedError extends Error {}

export const generateMetadata = metadata(PAGE_KEY, {
  title: async (params) => {
    const { teamSlug } = params;
    const t = await getTranslations(PAGE_KEY);
    const event = await getCurrentEvent();
    const team = !event || !teamSlug ? null : await getTeamBySlug(event.slug, teamSlug);
    return `${t('title')} | ${team?.name ?? ''}`;
  }
});

export default async function TeamPage({ params, searchParams }: PageProps<`/team/[teamSlug]`>) {
  const { teamSlug } = await params;
  const event = await getCurrentEventOrRedirect();
  const team = teamSlug ? await getTeamBySlug(event.slug, teamSlug) : null;

  if (!team) {
    notFound();
  }

  const filters = { ...recordToShiftFilters(await searchParams), teamId: team.id };
  const qualifications = await getQualificationsForEvent(team.eventId).then((quals) =>
    quals.filter((q) => !q.teamId || q.teamId === team.id)
  );
  const user = (await currentUser())!; // checkAuthorisation below redirects if there is no user
  const shifts = filterVisibleShifts(
    user,
    event,
    await getFilteredShiftsForEvent(team.eventId, filters)
  );
  shifts.sort((a, b) => {
    const dayDiff = a.eventDay - b.eventDay;
    if (dayDiff !== 0) {
      return dayDiff;
    }
    return a.startTime.localeCompare(b.startTime);
  });

  const editorRoles: UserRole[] = [
    { type: 'admin' },
    { type: 'organiser', eventId: team.eventId },
    { type: 'team-lead', eventId: team.eventId, teamId: team.id }
  ];

  const hasAccess = await checkAuthorisation(editorRoles, true);
  const isEditable = !hasEventStarted(event) && hasAccess;
  const t = await getTranslations(PAGE_KEY);
  const ticketChecksEnabled = isPretixTicketCheckEnabled();
  const userHasValidTicket =
    !ticketChecksEnabled || (await hasValidPretixTicketForEvent(user.email, event.slug));
  const permissions = getPermissionsProfile(user);
  const shiftVolunteers = await getVolunteersForShifts(
    shifts.map((s) => s.id),
    permissions,
    event.id
  );
  const userShifts = new Set(
    (await getShiftsForVolunteer(event.id, permissions.userId)).map((s) => s.id)
  );
  const userQualifications = new Set(
    (await getQualificationsForUser(permissions.userId, event.id)).map((q) => q.id)
  );

  const onSaveShift = getSaveShiftAction({
    isEditable,
    event,
    redirectUri: getTeamShiftsPath(teamSlug)
  });

  const onDeleteShift = getDeleteShiftAction({
    isEditable,
    event,
    redirectUri: getTeamShiftsPath(teamSlug)
  });

  const onSignup = async (shiftId: ShiftId) => {
    'use server';
    if (!permissions.userId) {
      unauthorized();
    }
    const hasValidTicket = await hasValidPretixTicketForEvent(user.email, event.slug);
    if (!hasValidTicket) {
      throw new Error('Valid event ticket required to sign up for shifts');
    }
    const shift = await getShiftById(shiftId);
    if (!shift) {
      notFound();
    }
    if (shift.teamId !== team.id) {
      throw new Error('Shift does not belong to this team');
    }
    if (!canViewShift(user, event, shift)) {
      notFound();
    }

    if (shift.requirements.length > 0) {
      const userQualifications = await getQualificationsForUser(permissions.userId, event.id);
      const userQualificationIds = new Set(
        userQualifications.map((qualification) => qualification.id)
      );

      const hasAllRequiredQualifications = shift.requirements.every((qualificationId) =>
        userQualificationIds.has(qualificationId)
      );

      if (!hasAllRequiredQualifications) {
        throw new Error('User does not have all required qualifications for this shift');
      }
    }

    if (!canSignupForShift(event, shift)) {
      unauthorized();
    }

    const t = await getTranslations(PAGE_KEY);
    try {
      await inTransaction(async (client) => {
        await getVolunteerSignupLock(permissions.userId, client);
        const overlapping = await getOverlappingShiftsForVolunteer(
          shiftId,
          permissions.userId,
          client
        );
        if (overlapping.length > 0) {
          throw new SignupRejectedError(
            t('signupOverlap', {
              shifts: overlapping.map((s) => `${s.title} (${formatShiftWhen(event, s)})`).join(', ')
            })
          );
        }
        await getShiftLock(shiftId, client);
        const numVolunteers = await getShiftSignupCount(shiftId, client);
        if (numVolunteers >= shift.maxVolunteers) {
          throw new SignupRejectedError(t('signupFull'));
        }
        await addVolunteerToShift(shiftId, permissions.userId, client);
      });
    } catch (e) {
      // Expected refusals go back to the card as a message; anything else is a real error
      if (e instanceof SignupRejectedError) {
        return { error: e.message };
      }
      throw e;
    }
    const teams = await getTeamsForEvent(event.id);
    const shifts = await getShiftsForVolunteer(event.id, permissions.userId);
    await sendUserShiftEmail({
      event,
      user,
      shifts,
      teams,
      batch: true
    });
    const path = getTeamShiftsPath(teamSlug);
    revalidatePath(path);
  };

  const onCancel = async (shiftId: ShiftId) => {
    'use server';
    if (!permissions.userId) {
      unauthorized();
    }

    const shift = await getShiftById(shiftId);
    if (!shift) {
      notFound();
    }
    if (shift.teamId !== team.id) {
      throw new Error('Shift does not belong to this team');
    }

    if (!canCancelShiftSignup(event, shift)) {
      unauthorized();
    }

    await removeVolunteerFromShift(shiftId, permissions.userId);
    const path = getTeamShiftsPath(teamSlug);
    revalidatePath(path);
  };

  const editableShifts = new Set(
    isEditable ? shifts.filter((s) => !hasShiftStarted(event, s)).map((s) => s.id) : []
  );

  return (
    <Flex direction="column" gap="2">
      {!isEditable && (
        <Heading my="4" as="h2">
          {t('title')}
        </Heading>
      )}
      {ticketChecksEnabled && !userHasValidTicket && (
        <Card
          style={
            {
              '--card-background-color': 'var(--amber-3)',
              borderColor: 'var(--amber-8)'
            } as React.CSSProperties
          }
        >
          <Flex direction="column" gap="1">
            <Text weight="bold">{t('ticketRequiredBannerTitle')}</Text>
            <Text>{t('ticketRequiredBannerDescription')}</Text>
          </Flex>
        </Card>
      )}
      <ShiftList
        event={event}
        teamId={team.id}
        shifts={shifts}
        userShifts={userShifts}
        userQualifications={userQualifications}
        qualifications={qualifications}
        shiftVolunteers={shiftVolunteers}
        exportLink={getTeamShiftsApiPath(event.slug, teamSlug, { format: 'csv' })}
        onSaveShift={isEditable ? onSaveShift : undefined}
        onDeleteShift={isEditable ? onDeleteShift : undefined}
        editableShifts={editableShifts}
        onSignup={userHasValidTicket ? onSignup : undefined}
        onCancel={onCancel}
      />
    </Flex>
  );
}
