'use client';

import * as React from 'react';
import { fetchWithStepUp } from '@/components/auth';
import styles from '@/components/auth/Auth.module.css';
import { Button, Input, Modal } from '@/components/ui';

interface TotpSetupProps {
  onClose: () => void;
  /** Called once the app is active, with backup codes when these are the account's first. */
  onAdded: (codes: string[] | null) => void;
}

/**
 * Scan a QR code, type the first code back.
 *
 * @param props - {@link TotpSetupProps}
 * @returns The dialog.
 */
export function TotpSetup({ onClose, onAdded }: TotpSetupProps): React.ReactElement {
  const [setup, setSetup] = React.useState<{ secret: string; qrCode: string } | null>(null);
  const [code, setCode] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Each POST issues a new secret, so a repeated effect would leave the QR code on screen dead.
  const started = React.useRef(false);

  const send = React.useCallback(async (method: string, body?: unknown): Promise<unknown> => {
    try {
      const response = await fetchWithStepUp('/api/auth/mfa/totp', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const parsed = (await response.json()) as { data?: unknown; error?: string };
      if (response.ok) return parsed.data;
      setError(parsed.error ?? 'That didn’t work. Try again.');
    } catch {
      setError('We couldn’t reach the server. Try again.');
    }
    return null;
  }, []);

  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send('POST').then((data) => setSetup(data as { secret: string; qrCode: string } | null));
  }, [send]);

  const confirm = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const data = (await send('PUT', { code })) as { backupCodes: string[] | null } | null;
    setBusy(false);
    if (data) onAdded(data.backupCodes);
    else setCode('');
  };

  return (
    <Modal opened onClose={onClose} size="sm" title="Set up an authenticator app">
      <div className={styles.stack}>
        {setup ? (
          <>
            <p className={styles.note}>Scan this with your authenticator app, or type the key in.</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL; nothing to optimise */}
            <img className={styles.qr} src={setup.qrCode} alt="QR code for your authenticator app" />
            <code className={styles.secret} aria-label="Setup key">
              {setup.secret}
            </code>
            <form className={styles.stack} onSubmit={(event) => void confirm(event)}>
              <Input
                label="Six-digit code"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <Button type="submit" fullWidth loading={busy} disabled={code.replace(/\s/g, '').length !== 6}>
                Turn on
              </Button>
            </form>
          </>
        ) : error ? null : (
          <p className={styles.note}>Creating your key…</p>
        )}
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
