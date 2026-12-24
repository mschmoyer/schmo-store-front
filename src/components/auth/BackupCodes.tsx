'use client';

import * as React from 'react';
import { notifications } from '@mantine/notifications';
import { Button } from '@/components/ui';
import styles from './Auth.module.css';

interface BackupCodesProps {
  codes: string[];
  /** Called once the merchant says they have them. */
  onSaved: () => void;
}

/**
 * New backup codes, shown once. The caller supplies the heading, since one is a card and one a dialog.
 *
 * @param props - {@link BackupCodesProps}
 * @returns The list and its buttons.
 */
export function BackupCodes({ codes, onSaved }: BackupCodesProps): React.ReactElement {
  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      notifications.show({ message: 'Backup codes copied.', color: 'green' });
    } catch {
      notifications.show({ message: 'Copying was blocked. Select the codes and copy them.', color: 'red' });
    }
  };

  return (
    <div className={styles.stack}>
      <ul className={styles.codes} aria-label="Backup codes">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className={styles.actions}>
        <Button variant="secondary" onClick={() => void copy()}>
          Copy codes
        </Button>
        <Button onClick={onSaved}>I’ve saved them</Button>
      </div>
    </div>
  );
}
