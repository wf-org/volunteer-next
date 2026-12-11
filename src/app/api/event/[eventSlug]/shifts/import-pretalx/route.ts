/**
 * Imports confirmed pretalx sessions (latest published schedule) as shifts,
 * and assigns each speaker to their session's shift by matching email.
 * Re-running the import updates existing shifts instead of duplicating them.
 * Speakers are assigned even when the session overlaps another of their shifts; those
 * clashes are reported back as a warning.
 */

import { inTransaction } from '@/db';
import { getPretalxEventSlug, getPretalxSessions, slotToShiftTiming } from '@/lib/pretalx';
import { getEventBySlug } from '@/service/event-service';
import {
  addVolunteerToShift,
  createShift,
  getOverlappingShiftsForVolunteer,
  getPretalxShiftsForEvent,
  setShiftPretalxRef,
  updateShift
} from '@/service/shift-service';
import { getTeamById } from '@/service/team-service';
import { getUsers } from '@/service/user-service';
import {
  encodePretalxImportResult,
  PRETALX_IMPORT_COOKIE,
  PRETALX_IMPORT_COOKIE_MAX_AGE
} from '@/lib/pretalx-import-result';
import { checkAuthorisation } from '@/session';
import { formatShiftWhen } from '@/utils/datetime';
import { getEventShiftsPath } from '@/utils/path';
import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';

/** Shift length for every imported pretalx session, regardless of session length. */
const PRETALX_SESSION_SHIFT_HOURS = 1;
/** Volunteer hours credited for every imported pretalx session. */
const PRETALX_SESSION_VOLUNTEER_HOURS = 2;

const redirectTo = (path: string): NextResponse =>
  new NextResponse(null, { status: 303, headers: { Location: path } });

/** The result details travel in a cookie (see pretalx-import-result.ts), not the URL */
const withImportStatus = (status: 'success' | 'failure'): string =>
  `${getEventShiftsPath()}?${new URLSearchParams({ pretalxImport: status }).toString()}`;

const getEventLengthDays = (event: EventInfo): number =>
  Math.round((event.endDate.getTime() - event.startDate.getTime()) / (1000 * 60 * 60 * 24));

export const POST = async (
  request: Request,
  { params }: RouteContext<'/api/event/[eventSlug]/shifts/import-pretalx'>
): Promise<Response> => {
  const importRunId = `pretalx-import-${Date.now()}`;
  const event = await getEventBySlug((await params).eventSlug);
  if (!event) {
    return new NextResponse(null, { status: 404 });
  }
  await checkAuthorisation([{ type: 'admin' }, { type: 'organiser', eventId: event.id }]);

  const formData = await request.formData();
  const teamId = formData.get('teamId')?.toString();
  const team = teamId ? await getTeamById(teamId) : null;
  if (!team || team.eventId !== event.id) {
    return redirectTo(withImportStatus('failure'));
  }

  try {
    const pretalxEventSlug = getPretalxEventSlug(event);
    console.info('[pretalx-import] start', { importRunId, eventId: event.id, pretalxEventSlug });

    const sessions = await getPretalxSessions(pretalxEventSlug);
    const existingShifts = await getPretalxShiftsForEvent(event.id);
    const usersByEmail = new Map<string, User>(
      (await getUsers())
        .filter((user) => !user.deletedAt)
        .map((user) => [user.email.trim().toLowerCase(), user])
    );
    const lastEventDay = getEventLengthDays(event);

    let createdCount = 0;
    let updatedCount = 0;
    let assignedCount = 0;
    /** Speaker emails with no volunteer account, and the sessions they're on */
    const unmatchedSessionsByEmail = new Map<string, string[]>();
    let skippedCount = 0;
    /** One entry per speaker whose session clashes with shifts they already have */
    const overlaps: string[] = [];

    for (const session of sessions) {
      let timing: ReturnType<typeof slotToShiftTiming> | null = null;
      try {
        timing = slotToShiftTiming(event.startDate, session.start, session.end);
      } catch {
        // invalid slot times; counted as skipped below
      }
      if (!timing || timing.eventDay < 0 || timing.eventDay > lastEventDay) {
        console.warn(
          '[pretalx-import] session has invalid time or is outside event dates, skipped',
          {
            importRunId,
            ref: session.ref
          }
        );
        skippedCount += 1;
        continue;
      }

      const speakers = session.speakerEmails
        .map((email) => usersByEmail.get(email))
        .filter((user): user is User => user !== undefined);
      for (const email of session.speakerEmails) {
        if (!usersByEmail.has(email)) {
          unmatchedSessionsByEmail.set(email, [
            ...(unmatchedSessionsByEmail.get(email) ?? []),
            session.title
          ]);
        }
      }
      const speakerCount = Math.max(1, session.speakerEmails.length);

      await inTransaction(async (client) => {
        const existing = existingShifts.get(session.ref);
        let shiftId: ShiftId;
        if (existing) {
          const updated = await updateShift(
            {
              ...existing,
              title: session.title,
              description: session.abstract,
              ...timing,
              durationHours: PRETALX_SESSION_SHIFT_HOURS,
              volunteerHours: PRETALX_SESSION_VOLUNTEER_HOURS,
              maxVolunteers: Math.max(existing.maxVolunteers, speakerCount)
            },
            client
          );
          shiftId = updated.id;
          updatedCount += 1;
        } else {
          const created = await createShift(
            {
              teamId: team.id,
              title: session.title,
              description: session.abstract,
              ...timing,
              durationHours: PRETALX_SESSION_SHIFT_HOURS,
              volunteerHours: PRETALX_SESSION_VOLUNTEER_HOURS,
              minVolunteers: speakerCount,
              maxVolunteers: speakerCount,
              isActive: false, // only admins, organizers and the team's leads see it
              requirements: []
            },
            client
          );
          await setShiftPretalxRef(created.id, session.ref, client);
          shiftId = created.id;
          createdCount += 1;
        }

        for (const speaker of speakers) {
          if (await addVolunteerToShift(shiftId, speaker.id, client)) {
            assignedCount += 1;
          }
          // Still assigned, but flagged so an organizer can sort it out
          const clashes = await getOverlappingShiftsForVolunteer(shiftId, speaker.id, client);
          if (clashes.length > 0) {
            const clashList = clashes
              .map((s) => `${s.title} (${formatShiftWhen(event, s)})`)
              .join(', ');
            overlaps.push(`${speaker.chosenName || speaker.name}: ${session.title} ↔ ${clashList}`);
          }
        }
      });
    }

    const sessionRefs = new Set(sessions.map((s) => s.ref));
    const notInScheduleCount = Array.from(existingShifts.keys()).filter(
      (ref) => !sessionRefs.has(ref)
    ).length;

    const summary = {
      sessionCount: sessions.length,
      createdCount,
      updatedCount,
      assignedCount,
      unmatchedSpeakerCount: unmatchedSessionsByEmail.size,
      skippedCount,
      notInScheduleCount,
      overlapCount: overlaps.length
    };
    if (overlaps.length > 0) {
      console.warn('[pretalx-import] speakers assigned to overlapping shifts', {
        importRunId,
        overlaps
      });
    }
    console.info('[pretalx-import] complete', { importRunId, eventId: event.id, ...summary });
    revalidatePath(getEventShiftsPath());
    const response = redirectTo(withImportStatus('success'));
    response.cookies.set(
      PRETALX_IMPORT_COOKIE,
      encodePretalxImportResult({
        counts: summary,
        overlaps,
        unmatchedSpeakers: Array.from(
          unmatchedSessionsByEmail,
          ([email, titles]) => `${email} (${titles.join(', ')})`
        )
      }),
      {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: getEventShiftsPath(),
        maxAge: PRETALX_IMPORT_COOKIE_MAX_AGE
      }
    );
    return response;
  } catch (error) {
    console.error('[pretalx-import] failed', { importRunId, eventId: event.id, error });
    return redirectTo(withImportStatus('failure'));
  }
};
