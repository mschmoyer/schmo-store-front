'use client';

import * as React from 'react';
import { browserSupportsWebAuthn, startAuthentication } from '@simplewebauthn/browser';
import { Button, Input } from '@/components/ui';
import styles from './Auth.module.css';

interface StepUpPromptProps {
  /** Called once the server has accepted a factor. */
  onVerified: () => void;
}

/** What `/api/auth/mfa` reports, as far as this prompt cares. */
interface Factors {
  passkeys: unknown[];
  totp: boolean;
}

/**
 * Asks for a second factor: a passkey if there is one, or a code.
 *
 * @param props - {@link StepUpPromptProps}
 * @returns The prompt.
 */
export function StepUpPrompt({ onVerified }: StepUpPromptProps): React.ReactElement {
  const [factors, setFactors] = React.useState<Factors | null>(null);
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void fetch('/api/auth/mfa')
      .then((response) => response.json())
      .then((body: { data?: Factors }) => setFactors(body.data ?? { passkeys: [], totp: true }))
      // Still offer the code box: the check itself may work even if this did not.
      .catch(() => setFactors({ passkeys: [], totp: true }));
  }, []);

  const submit = async (proof: Record<string, unknown>): Promise<void> => {
    const response = await fetch('/api/auth/mfa/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(proof),
    });
    if (response.ok) {
      onVerified();
      return;
    }
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    setError(body?.error ?? 'That didn’t work. Try again.');
    setCode('');
  };

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      const cancelled = failure instanceof Error && failure.name === 'NotAllowedError';
      setError(cancelled ? 'Passkey cancelled.' : 'That didn’t work. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const verifyPasskey = (): Promise<void> =>
    run(async () => {
      const response = await fetch('/api/auth/mfa/verify');
      const body = (await response.json()) as {
        data: Parameters<typeof startAuthentication>[0]['optionsJSON'] | null;
      };
      if (!body.data) throw new Error('No passkey');
      await submit({ passkey: await startAuthentication({ optionsJSON: body.data }) });
    });

  if (!factors) return <p className={styles.note}>Checking your options…</p>;
  const hasPasskey = factors.passkeys.length > 0 && browserSupportsWebAuthn();

  return (
    <div className={styles.stack}>
      {hasPasskey ? (
        <>
          <Button type="button" fullWidth loading={busy} onClick={() => void verifyPasskey()}>
            Use a passkey
          </Button>
          <div className={styles.divider}>or</div>
        </>
      ) : null}
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => submit({ code }));
        }}
      >
        <Input
          label={factors.totp ? 'Authenticator or backup code' : 'Backup code'}
          autoComplete="one-time-code"
          autoFocus={!hasPasskey}
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button type="submit" fullWidth variant={hasPasskey ? 'secondary' : 'primary'} loading={busy} disabled={!code.trim()}>
          Verify
        </Button>
      </form>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
