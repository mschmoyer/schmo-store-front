'use client';

import * as React from 'react';
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';
import { fetchWithStepUp } from '@/components/auth';
import styles from '@/components/auth/Auth.module.css';
import { Badge, Button, Card, CardBody, CardHeader } from '@/components/ui';
import { TotpSetup } from './TotpSetup';

/** `GET /api/auth/mfa`. */
export interface FactorState {
  passkeys: Array<{ id: string; name: string; createdAt: string; lastUsedAt: string | null }>;
  totp: boolean;
  backupCodesRemaining: number;
}

interface FactorsCardProps {
  factors: FactorState;
  /** Called after any change, with new backup codes when some were issued. */
  onChanged: (codes?: string[] | null) => void;
}

/**
 * Name a passkey after the device making it, so a list of them means something later.
 *
 * @returns E.g. `Mac`, or `Passkey`.
 */
function deviceName(): string {
  const match = /iPhone|iPad|Android|Mac|Windows|CrOS|Linux/.exec(navigator.userAgent)?.[0];
  return match === 'CrOS' ? 'Chromebook' : (match ?? 'Passkey');
}

/**
 * Add and remove passkeys, an authenticator app and backup codes.
 *
 * @param props - {@link FactorsCardProps}
 * @returns The card.
 */
export function FactorsCard({ factors, onChanged }: FactorsCardProps): React.ReactElement {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [addingTotp, setAddingTotp] = React.useState(false);
  const enrolled = factors.totp || factors.passkeys.length > 0;

  /** Send a request; report its failure here, or hand back its data. */
  const send = async <T,>(url: string, method: string, body?: unknown): Promise<{ data: T } | null> => {
    const response = await fetchWithStepUp(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const parsed = (await response.json().catch(() => null)) as { data?: T; error?: string } | null;
    if (response.ok) return { data: parsed?.data as T };
    setError(parsed?.error ?? 'That didn’t work. Try again.');
    return null;
  };

  const run = async (key: string, action: () => Promise<void>): Promise<void> => {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (failure) {
      const name = failure instanceof Error ? failure.name : '';
      setError(
        name === 'NotAllowedError'
          ? 'Passkey setup was cancelled.'
          : name === 'InvalidStateError'
            ? 'This device already has a passkey for your account.'
            : 'That didn’t work. Try again.'
      );
    } finally {
      setBusy(null);
    }
  };

  const addPasskey = (): Promise<void> =>
    run('passkey', async () => {
      const options = await send<Parameters<typeof startRegistration>[0]['optionsJSON']>(
        '/api/auth/mfa/passkeys',
        'POST'
      );
      if (!options) return;
      const response = await startRegistration({ optionsJSON: options.data });
      const added = await send<{ backupCodes: string[] | null }>('/api/auth/mfa/passkeys', 'PUT', {
        response,
        name: deviceName(),
      });
      if (added) onChanged(added.data.backupCodes);
    });

  const remove = (key: string, url: string, body?: unknown): Promise<void> =>
    run(key, async () => {
      if (!window.confirm('Remove this? You will no longer be able to use it to confirm it’s you.')) return;
      if (await send(url, 'DELETE', body)) onChanged();
    });

  const newCodes = (): Promise<void> =>
    run('codes', async () => {
      if (!window.confirm('Create new backup codes? Your old ones stop working.')) return;
      const created = await send<{ backupCodes: string[] }>('/api/auth/mfa/backup-codes', 'POST');
      if (created) onChanged(created.data.backupCodes);
    });

  return (
    <Card>
      <CardHeader
        title="Two-step verification"
        titleAs="h2"
        subtitle="Asked for before anyone can change your payouts, ShipStation key or these settings."
        action={<Badge tone={enrolled ? 'mint' : 'amber'}>{enrolled ? 'On' : 'Off'}</Badge>}
      />
      <CardBody>
        <ul className={styles.rows}>
          {factors.passkeys.map((passkey) => (
            <li key={passkey.id} className={styles.rowItem}>
              <div className={styles.rowMain}>
                <p className={styles.rowTitle}>Passkey: {passkey.name}</p>
                <p className={styles.note}>Added {new Date(passkey.createdAt).toLocaleDateString()}</p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                aria-label={`Remove passkey ${passkey.name}`}
                loading={busy === passkey.id}
                onClick={() => void remove(passkey.id, '/api/auth/mfa/passkeys', { id: passkey.id })}
              >
                Remove
              </Button>
            </li>
          ))}
          <li className={styles.rowItem}>
            <div className={styles.rowMain}>
              <p className={styles.rowTitle}>{factors.passkeys.length > 0 ? 'Another passkey' : 'Passkey'}</p>
              <p className={styles.note}>Your fingerprint, face or device PIN. The strongest option.</p>
            </div>
            <Button
              variant={enrolled ? 'secondary' : 'primary'}
              size="sm"
              loading={busy === 'passkey'}
              disabled={!browserSupportsWebAuthn()}
              onClick={() => void addPasskey()}
            >
              Add passkey
            </Button>
          </li>
          <li className={styles.rowItem}>
            <div className={styles.rowMain}>
              <p className={styles.rowTitle}>Authenticator app</p>
              <p className={styles.note}>
                {factors.totp ? 'Set up.' : 'A six-digit code from an app such as Google Authenticator or 1Password.'}
              </p>
            </div>
            {factors.totp ? (
              <Button
                variant="secondary"
                size="sm"
                aria-label="Remove authenticator app"
                loading={busy === 'totp'}
                onClick={() => void remove('totp', '/api/auth/mfa/totp')}
              >
                Remove
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setAddingTotp(true)}>
                Set up app
              </Button>
            )}
          </li>
          {enrolled ? (
            <li className={styles.rowItem}>
              <div className={styles.rowMain}>
                <p className={styles.rowTitle}>Backup codes</p>
                <p className={styles.note}>{factors.backupCodesRemaining} left</p>
              </div>
              <Button variant="secondary" size="sm" loading={busy === 'codes'} onClick={() => void newCodes()}>
                Create new codes
              </Button>
            </li>
          ) : null}
        </ul>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        {addingTotp ? (
          <TotpSetup
            onClose={() => setAddingTotp(false)}
            onAdded={(codes) => {
              setAddingTotp(false);
              onChanged(codes);
            }}
          />
        ) : null}
      </CardBody>
    </Card>
  );
}
