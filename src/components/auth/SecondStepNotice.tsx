'use client';

import * as React from 'react';
import { Button } from '@/components/ui';
import { Banner } from '@/components/wizard';
import type { MfaDenialCode } from '@/lib/auth/mfa/policy';
import { onSecondStepAdded, setUpSecondStep } from './step-up';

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
 * Says a second step is needed before the merchant types something that setting one up would lose.
 *
 * A recent sign-in can add one in place, and Save asks for it then, so there is nothing to warn about.
 *
 * @param props - {@link SecondStepNoticeProps}
 * @returns The notice, or `null` when setup would not leave the page or could not be checked.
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

  const needed = status && !status.totp && status.passkeys.length === 0;
  if (!needed || status.enrollBlockedBy !== 'REAUTH_REQUIRED') return null;

  return (
    <Banner
      tone="warning"
      title={`Set up two-step verification before you ${before}`}
      action={
        <Button size="sm" variant="secondary" onClick={setUpSecondStep}>
          Set it up
        </Button>
      }
    >
      {reason} It starts with signing in to Google again, which leaves this page, so do it before you type
      anything here.
    </Banner>
  );
}
