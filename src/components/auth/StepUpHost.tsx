'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { Button, Modal } from '@/components/ui';
import type { MfaDenialCode } from '@/lib/auth/mfa/policy';
import { GoogleButton } from './GoogleButton';
import { StepUpPrompt } from './StepUpPrompt';
import { setStepUpHandler } from './step-up';
import styles from './Auth.module.css';

const COPY: Record<MfaDenialCode, { title: string; description: string }> = {
  MFA_REQUIRED: {
    title: 'Confirm it’s you',
    description: 'This change affects your payouts or your account’s security.',
  },
  MFA_ENROLL_REQUIRED: {
    title: 'Set up two-step verification',
    description: 'Changes to payouts and connected accounts need a second step. It takes about a minute.',
  },
  REAUTH_REQUIRED: {
    title: 'Sign in again',
    description: 'It has been a while. Sign in with Google once more to change your security settings.',
  },
};

/**
 * The dialog behind `fetchWithStepUp`. Mount once per shell.
 *
 * @returns The dialog, closed until a request needs it.
 */
export function StepUpHost(): React.ReactElement {
  const pathname = usePathname();
  const [pending, setPending] = React.useState<{ code: MfaDenialCode; settle: (ok: boolean) => void } | null>(null);

  React.useEffect(() => {
    setStepUpHandler((code) => new Promise((settle) => setPending({ code, settle })));
    return () => setStepUpHandler(null);
  }, []);

  const close = (ok: boolean): void => {
    pending?.settle(ok);
    setPending(null);
  };

  return (
    <Modal
      opened={pending !== null}
      onClose={() => close(false)}
      size="sm"
      title={pending ? COPY[pending.code].title : undefined}
      description={pending ? COPY[pending.code].description : undefined}
    >
      <div className={styles.stack}>
        {pending?.code === 'MFA_REQUIRED' ? <StepUpPrompt onVerified={() => close(true)} /> : null}
        {pending?.code === 'MFA_ENROLL_REQUIRED' ? (
          <Button href={`/admin/security?next=${encodeURIComponent(pathname)}`} fullWidth>
            Set it up
          </Button>
        ) : null}
        {pending?.code === 'REAUTH_REQUIRED' ? <GoogleButton next={pathname} label="Sign in with Google" /> : null}
      </div>
    </Modal>
  );
}
