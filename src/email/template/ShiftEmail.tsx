/**
 * Email template for volunteer shift emails
 * @since 2026-03-31
 * @author Michael Townsend <@continuities>
 */

import { EmailLayout, absoluteUrl, emailStyles } from '@/email/layout';
import { getListByDate } from '@/utils/date';
import { addHoursToTimeString, eventDayToDate, to12HourTimeString } from '@/utils/datetime';
import { getMyShiftsPath } from '@/utils/path';
import { getTranslations } from 'next-intl/server';

const TEMPLATE_KEY = 'ShiftEmail';

interface Props {
  name: string;
  event: EventInfo;
  shifts: ShiftInfo[];
  teams: TeamInfo[];
}

const formatShiftTime = (time: TimeString, timeFormat?: '12h' | '24h') =>
  timeFormat === '12h' ? to12HourTimeString(time) : time;

const ShiftRow = ({
  shift,
  team,
  timeFormat
}: {
  shift: ShiftInfo;
  team: TeamInfo | undefined;
  timeFormat?: '12h' | '24h';
}) => (
  <>
    {shift.title}
    {team ? ` (${team.name})` : ''} {formatShiftTime(shift.startTime, timeFormat)} to{' '}
    {formatShiftTime(addHoursToTimeString(shift.startTime, shift.durationHours), timeFormat)}
  </>
);

export async function body({ event, name, shifts, teams }: Props) {
  const t = await getTranslations(TEMPLATE_KEY);
  const teamsById = Object.fromEntries(teams.map((team) => [team.id, team]));
  const shiftsByDate = getListByDate(shifts, (s) => eventDayToDate(event.startDate, s.eventDay));
  const myShiftsUrl = absoluteUrl(getMyShiftsPath());
  return (
    <EmailLayout event={event} heading={t('heading')}>
      <p style={emailStyles.paragraph}>{t('greeting', { name })}</p>
      <p style={emailStyles.paragraph}>{t('thanks', { eventName: event.name })}</p>
      <p style={emailStyles.paragraph}>
        <strong style={emailStyles.strong}>{t('yourShifts')}</strong>
      </p>
      <ul style={emailStyles.list}>
        {Object.entries(shiftsByDate).map(([date, shifts]) => (
          <li key={date} style={{ marginBottom: '8px' }}>
            <strong style={emailStyles.strong}>{date}</strong>
            <ul style={{ paddingLeft: '20px', margin: '4px 0 0' }}>
              {shifts.map((shift) => (
                <li key={shift.id}>
                  <ShiftRow
                    shift={shift}
                    team={teamsById[shift.teamId]}
                    timeFormat={event.timeFormat}
                  />
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      {myShiftsUrl && (
        <p style={emailStyles.paragraph}>
          {t.rich('viewShifts', {
            link: () => (
              <a href={myShiftsUrl} style={emailStyles.link}>
                {myShiftsUrl}
              </a>
            )
          })}
        </p>
      )}
      <p style={emailStyles.paragraph}>{t('closing', { eventName: event.name })}</p>
      <p style={emailStyles.paragraph}>
        {t('signOff')}
        <br />
        {t('signature', { eventName: event.name })}
      </p>
    </EmailLayout>
  );
}

export async function subject({ event }: Props) {
  const t = await getTranslations(TEMPLATE_KEY);
  return t('subject', { eventName: event.name });
}
