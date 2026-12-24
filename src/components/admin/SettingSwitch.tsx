'use client';

/** A setting and its switch on one row, with the label naming the switch. */

import React, { useId } from 'react';
import { Group, Switch, Text, type SwitchProps } from '@mantine/core';

/** Props for {@link SettingSwitch}. */
export interface SettingSwitchProps extends Omit<SwitchProps, 'onChange' | 'label' | 'description'> {
  label: string;
  help: string;
  onChange: (checked: boolean) => void;
}

/**
 * A labelled switch.
 *
 * @param props - {@link SettingSwitchProps}
 * @returns The row.
 */
export function SettingSwitch({ label, help, onChange, ...props }: SettingSwitchProps): React.ReactElement {
  const id = useId();
  return (
    <Group justify="space-between" wrap="nowrap" gap="md">
      <div>
        <Text size="sm" fw={500} id={`${id}-label`}>
          {label}
        </Text>
        <Text size="xs" c="dimmed" id={`${id}-help`}>
          {help}
        </Text>
      </div>
      <Switch
        {...props}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-help`}
        onChange={(event) => onChange(event.currentTarget.checked)}
      />
    </Group>
  );
}
