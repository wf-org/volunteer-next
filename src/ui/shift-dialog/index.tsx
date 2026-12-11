/**
 * A fullscreen dialog for creating/editing a shift.
 * @since 2026-02-24
 * @author Michael Townsend <@continuities>
 */

'use client';

import {
  Button,
  Dialog,
  Flex,
  TextField,
  Text,
  Checkbox,
  Select,
  TextArea
} from '@radix-ui/themes';
import { useTranslations } from 'next-intl';
import { EventDaySelect, TimeSelect } from '@/ui/datepicker';
import FormDialog, { FormField } from '@/ui/form-dialog';
import { useEffect, useRef, useState } from 'react';
import DeleteButton from '@/ui/delete-button';
import { SHIFT_HOURS_STEP } from '@/validator/shift-validator';

interface BaseProps {
  startDate: Date;
  qualifications: QualificationInfo[];
  editing?: PartialBy<ShiftInfo, 'id'>;
  creating?: boolean;
  onClose?: () => void;
  onSubmit?: (data: FormData) => Promise<void>;
  onDelete?: (shiftId: ShiftId) => Promise<void>;
  timeFormat?: '12h' | '24h';
}

type PropsWithTeam = BaseProps & { teamId: TeamId; teams?: never };
type PropsWithoutTeam = BaseProps & { teamId?: never; teams: TeamInfo[] };

type Props = PropsWithTeam | PropsWithoutTeam;

export default function ShiftDialog({
  startDate,
  teamId,
  teams,
  qualifications,
  creating = false,
  editing = undefined,
  onClose,
  onSubmit,
  onDelete,
  timeFormat
}: Props) {
  const open = creating || Boolean(editing);
  const t = useTranslations('ShiftDialog');
  const title = t(editing ? (editing.id ? 'editShift' : 'copyShift') : 'addShift');
  const [currentMin, setCurrentMin] = useState<number>(editing?.minVolunteers ?? 0);
  const [currentTeam, setCurrentTeam] = useState<TeamId | undefined>(editing?.teamId ?? teamId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockedRef = useRef(false);

  const onSubmitOnce = async (data: FormData) => {
    if (submitLockedRef.current || !onSubmit) {
      return;
    }
    submitLockedRef.current = true;
    setIsSubmitting(true);
    try {
      await onSubmit(data);
    } finally {
      submitLockedRef.current = false;
      setIsSubmitting(false);
    }
  };

  useEffect(() => {
    if (open) {
      setCurrentTeam(editing?.teamId ?? teamId);
      setCurrentMin(editing?.minVolunteers ?? 0);
      setIsSubmitting(false);
      submitLockedRef.current = false;
    }
  }, [open, editing?.teamId, editing?.minVolunteers, teamId]);
  const qualificationOptions = qualifications.filter((q) => !q.teamId || q.teamId === currentTeam);
  return (
    <FormDialog description={title} open={open} onClose={onClose}>
      <input type="hidden" name="id" value={editing?.id ?? ''} />
      {(editing?.teamId ?? teamId) && (
        <input type="hidden" name="teamId" value={editing?.teamId ?? teamId} />
      )}
      <Flex direction="column" align="start" height="100%">
        <Dialog.Title as="h2" mt="4" mb="6">
          {title}
        </Dialog.Title>

        {editing?.id && editing.id && onDelete && (
          <DeleteButton
            title={t('deleteShift')}
            variant="soft"
            color="red"
            onDelete={async () => {
              await onDelete(editing!.id!); // Guarded in the condition above
              onClose && onClose();
            }}
            description={t('deleteShiftConfirmation')}
            withText
          />
        )}

        <Flex direction="column" gap="4" mt="6" width="100%">
          <Text as="label">
            <Flex gap="2" align="center">
              <Checkbox name="isActive" defaultChecked={editing?.isActive ?? true} />
              {t('active')}
            </Flex>
          </Text>
          <Text as="label">
            <Flex gap="2" align="center">
              <Checkbox name="allowOverlap" defaultChecked={editing?.allowOverlap ?? false} />
              {t('allowOverlap')}
            </Flex>
          </Text>
          {teams && creating && (
            <FormField ariaId="shift-team" name={t('team')} description={t('teamDescription')}>
              <Select.Root
                required
                name="teamId"
                defaultValue={editing?.teamId}
                onValueChange={(value) => setCurrentTeam(value)}
              >
                <Select.Trigger placeholder={t('team')} />
                <Select.Content>
                  {teams.map((team) => (
                    <Select.Item key={team.id} value={team.id}>
                      {team.name}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </FormField>
          )}
          <FormField ariaId="shift-title" name={t('title')} description={t('titleDescription')}>
            <TextField.Root
              defaultValue={editing?.title}
              aria-labelledby="shift-title"
              name="title"
              placeholder={t('titlePlaceholder')}
              required
            />
          </FormField>
          <FormField
            ariaId="shift-description"
            name={t('description')}
            description={t('descriptionDescription')}
          >
            <TextArea
              defaultValue={editing?.description ?? ''}
              aria-labelledby="shift-description"
              name="description"
              placeholder={t('descriptionPlaceholder')}
              rows={4}
            />
          </FormField>
          <FormField ariaId="shift-day" name={t('shiftDay')} description={t('shiftDayDescription')}>
            <EventDaySelect
              startDate={startDate}
              defaultValue={editing?.eventDay ?? 0}
              ariaLabel={t('shiftDay')}
              name="shift-day"
              required
            />
          </FormField>
          <FormField
            ariaId="shift-time"
            name={t('shiftTime')}
            description={t('shiftTimeDescription')}
          >
            <TimeSelect
              defaultValue={editing?.startTime}
              ariaLabel={t('shiftTime')}
              name="shift-time"
              required
              timeFormat={timeFormat}
            />
          </FormField>
          <FormField ariaId="shift-length" name={t('length')} description={t('lengthDescription')}>
            <TextField.Root
              aria-labelledby="shift-length"
              name="durationHours"
              type="number"
              min={SHIFT_HOURS_STEP}
              step={SHIFT_HOURS_STEP}
              defaultValue={editing?.durationHours ?? 0}
              required
            />
          </FormField>
          <FormField
            ariaId="shift-volunteer-hours"
            name={t('volunteerHours')}
            description={t('volunteerHoursDescription')}
          >
            <TextField.Root
              aria-labelledby="shift-volunteer-hours"
              name="volunteerHours"
              type="number"
              min={SHIFT_HOURS_STEP}
              step={SHIFT_HOURS_STEP}
              placeholder={t('volunteerHoursPlaceholder')}
              defaultValue={editing?.volunteerHours ?? ''}
            />
          </FormField>
          <FormField
            ariaId="min-volunteers"
            name={t('minVolunteers')}
            description={t('minVolunteersDescription')}
          >
            <TextField.Root
              aria-labelledby="min-volunteers"
              name="minVolunteers"
              type="number"
              min={0}
              onChange={(e) => {
                const value = Number(e.currentTarget.value);
                if (isNaN(value)) {
                  return;
                }
                setCurrentMin(value);
              }}
              defaultValue={editing?.minVolunteers ?? 0}
              required
            />
          </FormField>
          <FormField
            ariaId="max-volunteers"
            name={t('maxVolunteers')}
            description={t('maxVolunteersDescription')}
          >
            <TextField.Root
              aria-labelledby="max-volunteers"
              name="maxVolunteers"
              type="number"
              min={Math.max(1, currentMin)}
              defaultValue={editing?.maxVolunteers ?? 0}
              required
            />
          </FormField>
          <FormField
            ariaId="shift-requirements"
            name={t('requirements')}
            description={t('requirementsDescription')}
          >
            <Flex direction="column" gap="2" role="group" aria-labelledby="shift-requirements">
              {qualificationOptions.length === 0 && (
                <Text size="2" color="gray">
                  {t('none')}
                </Text>
              )}

              {qualificationOptions.map((q) => (
                <Text as="label" key={q.id} size="2">
                  <Flex gap="2" align="center">
                    <Checkbox
                      name="requirements"
                      value={q.id}
                      defaultChecked={editing?.requirements?.includes(q.id) ?? false}
                    />
                    {q.name}
                  </Flex>
                </Text>
              ))}
            </Flex>
          </FormField>
        </Flex>
        <Flex gap="4" mt="auto" py="4">
          <Dialog.Close>
            <Button color="gray" variant="soft" data-umami-event="Cancel shift dialog">
              {t('cancel')}
            </Button>
          </Dialog.Close>
          <Button
            variant="soft"
            formAction={onSubmitOnce}
            disabled={isSubmitting}
            data-umami-event="Save shift dialog"
          >
            {t('save')}
          </Button>
        </Flex>
      </Flex>
    </FormDialog>
  );
}
