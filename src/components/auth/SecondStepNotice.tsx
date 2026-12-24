'use client';

import * as React from 'react';
import { Alert } from '@mantine/core';
import { IconShieldLock } from '@tabler/icons-react';
import { Button } from '@/components/ui';
import type { MfaDenialCode } from '@/lib/auth/mfa/policy';
import { onSecondStepAdded, setUpSecondStep } from './step-up';
import styles from './Auth.module.css';

interface SecondStepNoticeProps {
  /** What will need the second step, completing "before you …": `save a ShipStation key`. */
  before: string;
  /** Why it does, as one sentence. */
  reason: string;
}

/** The part of `GET /api/auth/mfa` this reads. */
interface FactorStatus {
  passkeys: unknown[];
  totp: boolean;
  enrollBlockedBy: MfaDenialCode | null;
}

/**
 * Says a second step is needed before the merchant starts, rather than after they press Save.
 *
 * @param props - {@link SecondStepNoticeProps}
 * @returns The notice, or `null` once a factor exists or when it could not be checked.
 */
export function SecondStepNotice({ before, reason }: SecondStepNoticeProps): React.ReactElement | null {
  const [status, setStatus] = React.useState<FactorStatus | null>(null);

  React.useEffect(() => {
    const check = async (): Promise<void> => {
      try {
        const response = await fetch('/api/auth/mfa', { cache: 'no-store' });
        const body = (await response.json()) as { data?: FactorStatus };
        if (response.ok && body.data) setStatus(body.data);
      } catch {
        // Only a heads-up: Save still asks.
      }
    };
    const recheck = (): void => void check();
    recheck();
    const stopListening = onSecondStepAdded(recheck);
    // It may have been set up in another tab, to keep what was typed in this one.
    window.addEventListener('focus', recheck);
    return () => {
      stopListening();
      window.removeEventListener('focus', recheck);
    };
  }, []);

  if (!status || status.totp || status.passkeys.length > 0) return null;

  return (
    <Alert
      color="yellow"
      variant="light"
      icon={<IconShieldLock size="1rem" />}
      title={`Set up two-step verification before you ${before}`}
    >
      <div className={styles.stack}>
        <p className={styles.note}>
          {reason}{' '}
          {status.enrollBlockedBy === 'REAUTH_REQUIRED'
            ? 'It starts with signing in to Google again, which leaves this page, so do it before you type anything here.'
            : 'It takes about a minute, and you stay on this page.'}
        </p>
        <div className={styles.actions}>
          <Button size="sm" onClick={setUpSecondStep}>
            Set it up
          </Button>
        </div>
      </div>
    </Alert>
  );
}
