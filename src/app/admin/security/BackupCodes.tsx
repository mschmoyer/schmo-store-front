'use client';

import * as React from 'react';
import { notifications } from '@mantine/notifications';
import { Button, Card, CardBody, CardHeader } from '@/components/ui';
import styles from '@/components/auth/Auth.module.css';

interface BackupCodesProps {
  codes: string[];
  /** Called once the merchant says they have them. */
  onSaved: () => void;
}

/**
 * Shows new backup codes, once.
 *
 * @param props - {@link BackupCodesProps}
 * @returns The panel.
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
    <Card accent>
      <CardHeader
        title="Save your backup codes"
        titleAs="h2"
        subtitle="Each works once, if you lose your phone or passkey. We can’t show them again."
      />
      <CardBody>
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
      </CardBody>
    </Card>
  );
}
