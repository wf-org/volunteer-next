/**
 * Builds queued emails that were stored as a template and parameters, at the time they are sent
 * @since 2026-12-04
 */

import { renderTemplate } from '@/email/template';
import { getEventsById } from '@/service/event-service';
import { getShiftsForVolunteer } from '@/service/shift-service';
import { getTeamsForEvent } from '@/service/team-service';
import { getUser } from '@/service/user-service';

export type DeferredEmailContent = { to: string; subject: string; body: string };

const renderShiftEmail = async ({
  eventId,
  userId
}: DeferredTemplateParamsMap['ShiftEmail']): Promise<DeferredEmailContent | null> => {
  const [event] = await getEventsById([eventId]);
  const user = await getUser(userId);
  if (!event || !user || user.deletedAt || !user.email) {
    return null;
  }
  const shifts = await getShiftsForVolunteer(event.id, user.id);
  // Every shift was cancelled or deleted while the email waited: nothing to tell them
  if (shifts.length === 0) {
    return null;
  }
  const teams = await getTeamsForEvent(event.id);
  const { subject, body } = await renderTemplate('ShiftEmail', {
    name: user.chosenName,
    event,
    shifts,
    teams
  });
  return { to: user.email, subject, body };
};

const renderers: {
  [T in DeferredTemplate]: (
    params: DeferredTemplateParamsMap[T]
  ) => Promise<DeferredEmailContent | null>;
} = {
  ShiftEmail: renderShiftEmail
};

/**
 * Whether a value names a template that can be built at send time
 * @param template - The value to check
 */
export const isDeferredTemplate = (template: unknown): template is DeferredTemplate =>
  typeof template === 'string' && Object.hasOwn(renderers, template);

/**
 * Builds a deferred email from current data
 * @param template - The template the email was queued with
 * @param params - The parameters it was queued with
 * @returns The email to send, or null if there is nothing to send any more
 */
export const renderDeferredEmail = <T extends DeferredTemplate>(
  template: T,
  params: DeferredTemplateParamsMap[T]
): Promise<DeferredEmailContent | null> => renderers[template](params);
