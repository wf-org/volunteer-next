/**
 * Higher-level email utilities
 * @since 2026-03-31
 * @author Michael Townsend <@continuities>
 */

import { sendEmailWithTemplate } from '@/email/template';
import { startMailer } from '@/email/mailer';
import { checkAuthorisation } from '@/session';
import { deleteUnsentEmail, hasUnsentEmail } from '@/service/email-service';

/** Default wait before a batched shift email is sent, so several signups make one email */
const DEFAULT_SHIFT_EMAIL_DELAY_MINUTES = 10;

const getShiftEmailDelayMs = (): number => {
  const minutes = Number(process.env.SHIFT_EMAIL_DELAY_MINUTES);
  return (
    (Number.isFinite(minutes) && minutes >= 0 ? minutes : DEFAULT_SHIFT_EMAIL_DELAY_MINUTES) *
    60_000
  );
};

const isEmailQueueEnabled = (): boolean => process.env.USE_EMAIL_QUEUE === 'true';

const getShiftEmailKey = (event: EventInfo, user: User): string =>
  `ShiftEmail:${event.slug}:${user.id}`;

/**
 * Send an email to a user about their volunteer shifts for an event
 * @param props.event - EventInfo for the event the user is volunteering for
 * @param props.user - User to send the email to
 * @param props.shifts - ShiftInfo[] for the shifts the user is signed up for
 * @param props.teams - TeamInfo[] for the teams the user is volunteering with
 * @param props.batch - Delay sending so later changes within the delay replace this email
 *   instead of sending another one. Only has an effect when the email queue is enabled.
 * @returns SendEmailResult from the email sending attempt
 */
export const sendUserShiftEmail = async ({
  event,
  user,
  shifts,
  teams,
  batch = false
}: {
  event: EventInfo;
  user: User;
  shifts: ShiftInfo[];
  teams: TeamInfo[];
  batch?: boolean;
}): Promise<SendEmailResult> =>
  sendEmailWithTemplate({
    key: getShiftEmailKey(event, user),
    to: user.email,
    template: 'ShiftEmail',
    props: {
      name: user.chosenName,
      event,
      shifts,
      teams
    },
    ...(batch && {
      sendAfter: new Date(Date.now() + getShiftEmailDelayMs()),
      // The scheduled mailer run sends it once sendAfter has passed
      startMailer: false
    })
  });

/**
 * After a user's shifts change without a new signup (e.g. a cancellation), updates their
 * pending batched shift email so it doesn't list stale shifts. Does nothing if no email is
 * waiting, so cancellations never send an email of their own.
 * @param props - Same as sendUserShiftEmail; shifts should be the user's current shifts
 */
export const refreshQueuedShiftEmail = async ({
  event,
  user,
  shifts,
  teams
}: {
  event: EventInfo;
  user: User;
  shifts: ShiftInfo[];
  teams: TeamInfo[];
}): Promise<void> => {
  if (!isEmailQueueEnabled()) {
    return;
  }
  const key = getShiftEmailKey(event, user);
  if (!(await hasUnsentEmail(key))) {
    return;
  }
  if (shifts.length === 0) {
    await deleteUnsentEmail(key);
    return;
  }
  await sendUserShiftEmail({ event, user, shifts, teams, batch: true });
};

/**
 * Gets a server action for sending a notification email to volunteers
 * @param param.volunteers - list of volunteers to send the email to
 * @param param.shiftsByVolunteerId - mapping of volunteer ID to their shifts
 * @param param.event - event info for the event the volunteers are signed up for
 * @param param.teams - list of teams for the event (used if including shifts in the email)
 * @returns a server action that takes email customisation options and sends the email to the volunteers
 */
export const getNotifyVolunteersAction =
  ({
    volunteers,
    shiftsByVolunteerId,
    event,
    teams,
    acceptedRoles
  }: {
    volunteers: VolunteerInfo[];
    shiftsByVolunteerId: Record<UserId, ShiftInfo[]>;
    event: EventInfo;
    teams: TeamInfo[];
    acceptedRoles: UserRoleMatchCriteria[];
  }) =>
  async ({ subject, body, includeShifts }: EmailCustomisation): Promise<SendEmailResult> => {
    'use server';
    await checkAuthorisation(acceptedRoles);
    const baseProps = { subject, body };
    const results = await Promise.all(
      volunteers
        .filter((v) => v.email)
        .map((volunteer) => {
          const shifts = [...(shiftsByVolunteerId[volunteer.id] || [])].sort((a, b) => {
            if (a.eventDay !== b.eventDay) {
              return a.eventDay - b.eventDay;
            }
            return a.startTime.localeCompare(b.startTime);
          });
          const props = includeShifts
            ? {
                ...baseProps,
                event,
                shifts,
                teams
              }
            : baseProps;
          return sendEmailWithTemplate({
            to: volunteer.email!, // we filtered out the ones without emails
            template: 'NotifyEmail',
            props,
            startMailer: false
          });
        })
    );
    if (results.some((r) => r.status === 'queued')) {
      await startMailer();
    }
    let successStatus: 'sent' | 'queued' = 'sent';
    for (const r of results) {
      if (r.status === 'failed') {
        return r;
      }
      if (r.status === 'queued') {
        successStatus = 'queued';
      }
    }
    return { status: successStatus };
  };
