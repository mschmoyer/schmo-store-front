'use client';

import * as React from 'react';
import { browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { Button } from '@/components/ui';
import type { MfaDenialCode } from '@/lib/auth/mfa/policy';
import { addPasskey } from './add-passkey';
import { denialIn } from './step-up';
import { TotpSetup } from './TotpSetup';
import styles from './Auth.module.css';

interface EnrollPromptProps {
  /** Called once a factor exists, with backup codes when these are the account's first. */
  onEnrolled: (codes: string[] | null) => void;
  /** Called when something else has to happen first, such as a fresh Google sign-in. */
  onDenied: (code: MfaDenialCode) => void;
}

/**
 * Adds an account's first second factor without leaving the page.
 *
 * @param props - {@link EnrollPromptProps}
 * @returns A choice of factor, then its setup.
 */
export function EnrollPrompt({ onEnrolled, onDenied }: EnrollPromptProps): React.ReactElement {
  const [ready, setReady] = React.useState(false);
  const [usingApp, setUsingApp] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  // The host passes a new function each render; the effect and `request` must not follow it.
  const denied = React.useRef(onDenied);
  React.useEffect(() => {
    denied.current = onDenied;
  });

  React.useEffect(() => {
    // Asked up front so nobody picks a factor and is only then sent to Google.
    void fetch('/api/auth/mfa', { cache: 'no-store' })
      .then((response) => response.json())
      .then((body: { data?: { enrollBlockedBy: MfaDenialCode | null } }) => {
        if (body.data?.enrollBlockedBy) denied.current(body.data.enrollBlockedBy);
        else setReady(true);
      })
      // Still offer the choice: the setup calls make the same check and report it.
      .catch(() => setReady(true));
  }, []);

  const request = React.useCallback(async (input: string, init?: RequestInit): Promise<Response> => {
    const response = await fetch(input, init);
    const code = await denialIn(response);
    if (code) denied.current(code);
    return response;
  }, []);

  const createPasskey = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    const added = await addPasskey(request);
    setBusy(false);
    if ('error' in added) setError(added.error);
    else onEnrolled(added.backupCodes);
  };

  if (!ready) return <p className={styles.note}>Checking your options…</p>;

  if (usingApp) {
    return (
      <div className={styles.stack}>
        <TotpSetup request={request} onAdded={onEnrolled} />
        <Button variant="ghost" size="sm" onClick={() => setUsingApp(false)}>
          Back
        </Button>
      </div>
    );
  }

  const passkeysWork = browserSupportsWebAuthn();
  return (
    <div className={styles.stack}>
      {passkeysWork ? (
        <>
          <Button fullWidth loading={busy} onClick={() => void createPasskey()}>
            Add a passkey
          </Button>
          <p className={styles.note}>Your fingerprint, face or device PIN. The strongest option.</p>
          <div className={styles.divider}>or</div>
        </>
      ) : null}
      <Button
        fullWidth
        variant={passkeysWork ? 'secondary' : 'primary'}
        disabled={busy}
        onClick={() => {
          setError(null);
          setUsingApp(true);
        }}
      >
        Use an authenticator app
      </Button>
      <p className={styles.note}>A six-digit code from an app such as Google Authenticator or 1Password.</p>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
