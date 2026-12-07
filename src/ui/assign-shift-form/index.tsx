/**
 * Form for an admin to assign a shift to a volunteer. Warns when the chosen shift overlaps
 * one the volunteer already has, but still allows it.
 * @since 2026-12-04
 */

'use client';

import { Button, Callout, Flex, Select } from '@radix-ui/themes';
import { ExclamationTriangleIcon, PlusIcon } from '@radix-ui/react-icons';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { FormField } from '@/ui/form-dialog';

export interface AssignShiftOption {
  id: ShiftId;
  label: string;
  /** Titles of the volunteer's shifts that this one overlaps */
  overlaps: string[];
}

interface Props {
  options: AssignShiftOption[];
  onAssign: (data: FormData) => Promise<void>;
}

export default function AssignShiftForm({ options, onAssign }: Props) {
  const t = useTranslations('VolunteerProfilePage');
  const [selectedId, setSelectedId] = useState<ShiftId | undefined>();
  const overlaps = options.find((option) => option.id === selectedId)?.overlaps ?? [];
  const disabled = options.length === 0;

  return (
    <Flex direction="column" gap="2" asChild>
      <form>
        <FormField
          ariaId="assign-shift"
          name={t('assignShiftLabel')}
          description={t('assignShiftDescription')}
        >
          <Select.Root
            disabled={disabled}
            name="shift-id"
            required
            value={selectedId}
            onValueChange={setSelectedId}
          >
            <Select.Trigger placeholder={t('select')} aria-labelledby="assign-shift" />
            <Select.Content>
              {options.map((option) => (
                <Select.Item key={option.id} value={option.id}>
                  {option.overlaps.length > 0
                    ? t('assignShiftOptionOverlaps', { label: option.label })
                    : option.label}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </FormField>
        {overlaps.length > 0 && (
          <Callout.Root color="amber" role="alert">
            <Callout.Icon>
              <ExclamationTriangleIcon />
            </Callout.Icon>
            <Callout.Text>
              {t('assignShiftOverlapWarning', { shifts: overlaps.join(', ') })}
            </Callout.Text>
          </Callout.Root>
        )}
        <Button
          disabled={disabled}
          variant="soft"
          style={{ alignSelf: 'flex-start' }}
          formAction={onAssign}
        >
          <PlusIcon />
          {t('assignShift')}
        </Button>
      </form>
    </Flex>
  );
}
