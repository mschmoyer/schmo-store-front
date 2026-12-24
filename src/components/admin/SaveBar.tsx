'use client';

/** The product form's one save, and the way back to what is stored. */

import React from 'react';
import { Button, Text } from '@mantine/core';
import { IconDeviceFloppy } from '@tabler/icons-react';

import styles from './SaveBar.module.css';

/** Props for {@link SaveBar}. */
export interface SaveBarProps {
  hasChanges: boolean;
  saving: boolean;
  /** The variants tab has a save of its own, which this one does not cover. */
  onVariants: boolean;
  onSave: () => void;
  onDiscard: () => void;
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The bar at the foot of the form. A phone shows it only while there is something to save.
 *
 * @param props - {@link SaveBarProps}
 * @returns The bar.
 */
export function SaveBar({ hasChanges, saving, onVariants, onSave, onDiscard, ref }: SaveBarProps): React.ReactElement {
  return (
    <div ref={ref} className={styles.bar} data-unsaved={hasChanges || undefined}>
      <Text size="sm" role="status" c={hasChanges ? undefined : 'dimmed'} className={styles.message}>
        {!hasChanges ? (
          'All changes saved'
        ) : onVariants ? (
          <>
            <span className={styles.wide}>Unsaved product changes. Variants save separately, above.</span>
            <span className={styles.narrow}>Unsaved product changes</span>
          </>
        ) : (
          <>
            <span className={styles.wide}>You have unsaved changes.</span>
            <span className={styles.narrow}>Unsaved changes</span>
          </>
        )}
      </Text>
      <div className={styles.buttons}>
        <Button variant="default" onClick={onDiscard} disabled={!hasChanges || saving}>
          Discard
        </Button>
        <Button
          leftSection={<IconDeviceFloppy size={16} />}
          classNames={{ section: styles.wide }}
          onClick={onSave}
          loading={saving}
          disabled={!hasChanges}
          aria-label="Save Changes"
        >
          Save<span className={styles.wide}>&nbsp;Changes</span>
        </Button>
      </div>
    </div>
  );
}
