/**
 * Info card for a volunteer shift
 * @since 2026-02-24
 * @author Michael Townsend <@continuities>
 */

'use client';

import {
  Badge,
  Box,
  Button,
  Callout,
  Card,
  Flex,
  Heading,
  IconButton,
  Text
} from '@radix-ui/themes';
import TimeSpan from '../time-span';
import { useTranslations } from 'next-intl';
import styles from './styles.module.css';
import Collapsible from '../collapsible';
import {
  Pencil2Icon,
  ChevronDownIcon,
  CopyIcon,
  Cross2Icon,
  ExclamationTriangleIcon
} from '@radix-ui/react-icons';
import { addHoursToTimeString, eventDayTimeToDate } from '@/utils/datetime';
import { getQualificationDetailsPath } from '@/utils/path';
import { useEffect, useRef, useState, useTransition } from 'react';
import ProgressBar from '../progress-bar';
import NextLink from 'next/link';
import Markdown from '@/ui/markdown';

interface Props {
  shift: ShiftInfo;
  volunteers: VolunteerInfo[];
  qualifications?: QualificationInfo[];
  isQualified?: boolean;
  collapsible?: boolean;
  onEdit?: () => void;
  onCopy?: () => void;
  onSignup?: () => Promise<SignupResult | void> | void;
  onCancel?: () => void;
  eventStartDate?: Date;
  timeFormat?: '12h' | '24h';
}

export default function ShiftCard({
  shift,
  eventStartDate,
  timeFormat,
  volunteers,
  qualifications = [],
  onEdit,
  onCopy,
  onSignup,
  onCancel,
  collapsible,
  isQualified
}: Props) {
  const t = useTranslations('ShiftCard');
  const startTime = eventStartDate
    ? eventDayTimeToDate(eventStartDate, shift.eventDay, shift.startTime)
    : shift.startTime;
  const endTime =
    startTime instanceof Date
      ? new Date(startTime.getTime() + shift.durationHours * 60 * 60 * 1000)
      : addHoursToTimeString(shift.startTime, shift.durationHours);
  const volunteerCount = volunteers.length;
  const [isExpanded, setIsExpanded] = useState(!collapsible);
  const [signupError, setSignupError] = useState<string | undefined>();
  const [isSigningUp, startSignup] = useTransition();
  const signupErrorRef = useRef<HTMLDivElement>(null);

  // Bring a refused signup into view, so it isn't missed further down a long list
  useEffect(() => {
    if (signupError) {
      signupErrorRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [signupError]);

  const handleSignup = () => {
    if (!onSignup) {
      return;
    }
    setSignupError(undefined);
    startSignup(async () => {
      try {
        const result = await onSignup();
        if (result?.error) {
          setSignupError(result.error);
        }
      } catch {
        setSignupError(t('signupFailed'));
      }
    });
  };

  const isFull = volunteerCount >= shift.maxVolunteers;
  const cantSignupMessage = isFull
    ? t('full')
    : qualifications.length > 0 && !isQualified
      ? qualifications.map((qualification) => qualification.errorMessage).join('\n')
      : undefined;
  const canSignup = !cantSignupMessage;
  const hasButtons = onSignup || onCancel;
  const hasActions = onEdit || onCopy || collapsible;

  return (
    <Card className={isExpanded ? styles.expanded : undefined}>
      <Flex direction="row" justify="between" gap="3">
        {/* Card content */}
        <Flex direction="column" gap="3" flexGrow="1">
          {/* Responsive content */}
          <Flex
            direction={{ initial: 'column', sm: 'row' }}
            align={{ initial: 'stretch', sm: 'start' }}
            gap="3"
          >
            {/* Title and Time */}
            <Flex direction="column">
              <Heading as="h3" size="4" weight="medium">
                {shift.title}
              </Heading>
              {shift.description && (
                <Text as="div" size="2" color="gray">
                  <Markdown content={shift.description} />
                </Text>
              )}
              <TimeSpan start={startTime} end={endTime} timeFormat={timeFormat} />
            </Flex>
            {/* Spots and Signup */}
            <Flex
              direction={{ initial: 'column', sm: 'row' }}
              justify="end"
              flexGrow="1"
              gap="3"
              display={{ initial: isExpanded ? 'flex' : 'none', sm: 'flex' }}
              className={collapsible ? styles.transitionOpen : undefined}
            >
              <Flex direction="row" gap="2" align="start" justify={{ sm: 'end' }} wrap="wrap">
                {qualifications.map((qualification) => (
                  <Badge key={qualification.id} color="yellow" asChild>
                    <NextLink href={getQualificationDetailsPath(qualification.id)}>
                      {t('requires')}: {qualification.name}
                    </NextLink>
                  </Badge>
                ))}
                <Flex direction="row" gap="2" align="center" wrap="wrap">
                  {!shift.isActive && <Badge color="orange">{t('inactive')}</Badge>}
                  {shift.allowOverlap && (
                    <Badge color="cyan" title={t('allowsOverlapDescription')}>
                      {t('allowsOverlap')}
                    </Badge>
                  )}
                  <Badge color="gray">
                    {t('max')}: {shift.maxVolunteers}
                  </Badge>
                  <Badge color="gray">
                    {t('min')}: {shift.minVolunteers}
                  </Badge>
                </Flex>
              </Flex>
              <Flex justify="end" align="start" gap="4" width="100%" maxWidth={{ sm: '326px' }}>
                <ProgressBar
                  filled={volunteerCount}
                  total={shift.maxVolunteers}
                  needed={Math.max(0, shift.minVolunteers - volunteerCount)}
                />
                {hasButtons && (
                  <Flex minWidth="110px" justify="end">
                    {onSignup && (
                      <Button
                        disabled={!canSignup}
                        loading={isSigningUp}
                        onClick={handleSignup}
                        title={cantSignupMessage}
                        data-umami-event="Shift sign up"
                        data-umami-event-team={shift.teamId}
                        data-umami-event-shift={shift.title}
                      >
                        {t('signup')}
                      </Button>
                    )}
                    {onCancel && (
                      <Button
                        onClick={onCancel}
                        color="red"
                        data-umami-event="Shift cancel"
                        data-umami-event-team={shift.teamId}
                        data-umami-event-shift={shift.title}
                      >
                        {t('cancel')}
                      </Button>
                    )}
                  </Flex>
                )}
              </Flex>
            </Flex>
          </Flex>

          {signupError && (
            <Callout.Root color="red" role="alert" ref={signupErrorRef}>
              <Callout.Icon>
                <ExclamationTriangleIcon />
              </Callout.Icon>
              <Flex align="start" justify="between" gap="2" width="100%">
                <Flex direction="column" gap="1">
                  <Callout.Text weight="bold">{t('signupRefusedTitle')}</Callout.Text>
                  <Callout.Text>{signupError}</Callout.Text>
                </Flex>
                <IconButton
                  size="1"
                  variant="ghost"
                  color="red"
                  aria-label={t('dismiss')}
                  onClick={() => setSignupError(undefined)}
                >
                  <Cross2Icon />
                </IconButton>
              </Flex>
            </Callout.Root>
          )}

          {/* Volunteer collapsible */}
          {volunteerCount > 0 && (
            <Flex
              direction="column"
              className={styles.transitionOpen}
              gap="3"
              style={!isExpanded ? { display: 'none' } : undefined}
            >
              <Collapsible header={<Text>{t('volunteers')}</Text>} defaultOpen={collapsible}>
                <Flex direction="column" gap="1">
                  {volunteers.map((volunteer) => (
                    <Text key={volunteer.id}>{volunteer.displayName}</Text>
                  ))}
                </Flex>
              </Collapsible>
            </Flex>
          )}
        </Flex>
        {/* Actions */}
        {hasActions && (
          <Flex
            direction="row"
            gap="4"
            position={{ initial: 'absolute', sm: 'static' }}
            ml={{ initial: '0', sm: '3' }}
            top="3"
            right="3"
          >
            {onCopy && (
              <IconButton
                aria-label={t('copyShift')}
                variant="ghost"
                onClick={onCopy}
                data-umami-event="Copy shift"
                data-umami-event-team={shift.teamId}
                data-umami-event-shift={shift.title}
              >
                <CopyIcon width={20} height={20} />
              </IconButton>
            )}
            {onEdit && (
              <IconButton
                aria-label={t('editShift')}
                variant="ghost"
                onClick={onEdit}
                data-umami-event="Edit shift"
                data-umami-event-team={shift.teamId}
                data-umami-event-shift={shift.title}
              >
                <Pencil2Icon width={20} height={20} />
              </IconButton>
            )}
            {collapsible && (
              <Box display={{ sm: 'none' }}>
                <IconButton
                  variant="ghost"
                  aria-label={isExpanded ? t('collapse') : t('expand')}
                  aria-expanded={isExpanded}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsExpanded((prev) => !prev);
                  }}
                >
                  <ChevronDownIcon className={styles.collapse} />
                </IconButton>
              </Box>
            )}
          </Flex>
        )}
      </Flex>
    </Card>
  );
}
