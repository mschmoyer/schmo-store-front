'use client';

/**
 * The options folded to one line on a phone, where the editor would otherwise push the first
 * variant a couple of screens down.
 */

import React, { useState } from 'react';
import { Button, Group, Text } from '@mantine/core';

import type { DraftOption } from './editorState';
import styles from './variants.module.css';

/** Props for {@link PhoneOptions}. */
export interface PhoneOptionsProps {
  options: readonly DraftOption[];
  /** Changes when a refused save names an option, which has to be seen to be fixed. */
  problems: readonly string[];
  /** The options editor. */
  children: React.ReactNode;
}

/**
 * A summary of the options, with the editor behind a button.
 *
 * @param props - {@link PhoneOptionsProps}
 * @returns The summary and, when open or when there are no options yet, the editor.
 */
export function PhoneOptions({ options, problems, children }: PhoneOptionsProps): React.ReactElement {
  const [open, setOpen] = useState(false);

  // Whoever has just added the first option is still working in the editor.
  const [count, setCount] = useState(options.length);
  if (count !== options.length) {
    if (count === 0) setOpen(true);
    setCount(options.length);
  }
  const [seen, setSeen] = useState(problems);
  if (seen !== problems) {
    setSeen(problems);
    if (problems.length > 0) setOpen(true);
  }

  if (options.length === 0) return <>{children}</>;

  const sizes = options.map((option) => option.values.length);
  const one = sizes.length === 1 && sizes[0] === 1;

  return (
    <>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <div className={styles.summary}>
          <Text fw={600} truncate>
            {options.map((option, at) => option.name || `Option ${at + 1}`).join(', ')}
          </Text>
          <Text size="sm" c="dimmed">
            {sizes.join(' × ')} option{one ? '' : 's'}
          </Text>
        </div>
        <Button
          variant="default"
          className={styles.target}
          aria-expanded={open}
          onClick={() => setOpen((shown) => !shown)}
        >
          {open ? 'Hide options' : 'Edit options'}
        </Button>
      </Group>
      {open && children}
    </>
  );
}
