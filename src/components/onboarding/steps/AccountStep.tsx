'use client';

import * as React from 'react';
import Link from 'next/link';
import { GoogleButton } from '@/components/auth';
import { StepPanel } from '@/components/wizard';
import { STEPS } from '../lib/steps';
import styles from '../Onboarding.module.css';

/**
 * Step 1 — who you are, answered by Google.
 *
 * The browser leaves for Google and returns through `/api/onboarding/account`, which opens the
 * onboarding record; the wizard then resumes on step 2. Someone who already has an account is simply
 * signed in to it.
 *
 * @returns The account step
 */
export default function AccountStep(): React.ReactElement {
  return (
    <StepPanel step={STEPS.account}>
      <GoogleButton next="/api/onboarding/account" />
      <p className={styles.signinHint}>
        Already have a store? <Link href="/login">Sign in instead</Link>.
      </p>
    </StepPanel>
  );
}
