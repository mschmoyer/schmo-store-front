'use client';

import * as React from 'react';
import styles from '@/components/auth/Auth.module.css';
import { Badge, Button, Card, CardBody, CardHeader, Checkbox } from '@/components/ui';
import type { AuthEvent } from '@/lib/auth/events';

interface SessionRow {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  current: boolean;
}

interface EventRow {
  id: string;
  event: AuthEvent;
  ipAddress: string | null;
  createdAt: string;
}

interface SessionsCardProps {
  /** Changes when the lists should be read again. */
  revision: number;
  /** How many apps are connected. */
  apps: number;
  /** Called after apps were disconnected here. */
  onAppsEnded: () => void;
}

const EVENT_LABELS: Record<AuthEvent, string> = {
  signed_in: 'Signed in',
  signed_out: 'Signed out',
  mfa_reset_by_operator: 'Two-step verification reset by support',
  google_linked: 'Google account connected',
  session_revoked: 'A session was ended',
  other_sessions_revoked: 'All other sessions were ended',
  mfa_verified: 'Second step confirmed',
  mfa_failed: 'Second step failed',
  mfa_locked: 'Too many wrong security codes',
  passkey_added: 'Passkey added',
  passkey_removed: 'Passkey removed',
  totp_added: 'Authenticator app added',
  totp_removed: 'Authenticator app removed',
  backup_codes_generated: 'New backup codes created',
  backup_code_used: 'Backup code used',
  stripe_connect_started: 'Stripe payout setup opened',
  stripe_disconnected: 'Stripe disconnected',
  shipstation_credentials_changed: 'ShipStation connection changed',
  shipstation_disconnected: 'ShipStation disconnected',
  app_connected: 'App connected',
  app_permissions_changed: 'A connected app’s permissions changed',
  app_disconnected: 'App disconnected',
  app_token_replayed: 'App disconnected: an old sign-in was reused',
};

/**
 * Describe a browser in words an owner would recognise.
 *
 * @param userAgent - The raw header.
 * @returns E.g. `Chrome on Mac`.
 */
function describeBrowser(userAgent: string | null): string {
  if (!userAgent) return 'Unknown browser';
  // Order matters: Edge also claims to be Chrome, and Chrome claims to be Safari.
  const browser = [
    ['Edg/', 'Edge'],
    ['Firefox/', 'Firefox'],
    ['Chrome/', 'Chrome'],
    ['Safari/', 'Safari'],
  ].find(([mark]) => userAgent.includes(mark))?.[1];
  const device = /iPhone|iPad|Android|Mac|Windows|Linux/.exec(userAgent)?.[0];
  return `${browser ?? 'Browser'}${device ? ` on ${device}` : ''}`;
}

/**
 * Where the account is signed in, and what has happened to it lately.
 *
 * @param props - {@link SessionsCardProps}
 * @returns Two cards.
 */
export function SessionsCard({ revision, apps, onAppsEnded }: SessionsCardProps): React.ReactElement {
  const [data, setData] = React.useState<{ sessions: SessionRow[]; events: EventRow[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  /** On unless they say otherwise: whoever got in may have let an app in too, and it would outlast them. */
  const [appsToo, setAppsToo] = React.useState(true);

  const load = React.useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/auth/sessions', { cache: 'no-store' });
      const body = (await response.json()) as { data?: { sessions: SessionRow[]; events: EventRow[] } };
      if (!body.data) throw new Error('No data');
      setData(body.data);
      setError(null);
    } catch {
      setError('Your sessions didn’t load. Refresh to try again.');
    }
  }, []);

  React.useEffect(() => {
    void (async () => load())();
  }, [load, revision]);

  const end = async (body: { id: string } | { others: true; apps: boolean }): Promise<void> => {
    const response = await fetch('/api/auth/sessions', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    await load();
    // After the reload, which clears the message on its own success.
    if (!response?.ok) setError('That session could not be ended. Try again.');
    else if ('apps' in body && body.apps) onAppsEnded();
  };

  const others = data?.sessions.filter((session) => !session.current).length ?? 0;

  return (
    <>
      <Card>
        <CardHeader
          title="Signed-in devices"
          titleAs="h2"
          subtitle="Sessions end on their own after seven days."
          action={
            others > 0 ? (
              <div className={styles.actions}>
                {apps > 0 ? (
                  <Checkbox
                    label="Disconnect apps too"
                    checked={appsToo}
                    onChange={(event) => setAppsToo(event.target.checked)}
                  />
                ) : null}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void end({ others: true, apps: apps > 0 && appsToo })}
                >
                  Sign out all others
                </Button>
              </div>
            ) : undefined
          }
        />
        <CardBody>
          <ul className={styles.rows} aria-label="Signed-in devices">
            {data?.sessions.map((session) => (
              <li key={session.id} className={styles.rowItem}>
                <div className={styles.rowMain}>
                  <p className={styles.rowTitle}>{describeBrowser(session.userAgent)}</p>
                  <p className={styles.note}>
                    {session.ipAddress ?? 'Unknown address'} · signed in{' '}
                    {new Date(session.createdAt).toLocaleString()}
                  </p>
                </div>
                {session.current ? (
                  <Badge tone="mint">This device</Badge>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => void end({ id: session.id })}>
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {error ? (
            <p className={styles.error} role="alert">
              {error}
            </p>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Recent activity" titleAs="h2" />
        <CardBody>
          <ul className={styles.rows} aria-label="Recent activity">
            {data?.events.map((event) => (
              <li key={event.id} className={styles.rowItem}>
                <p className={styles.rowTitle}>{EVENT_LABELS[event.event] ?? event.event}</p>
                <p className={styles.note}>
                  {event.ipAddress ? `${event.ipAddress} · ` : ''}
                  {new Date(event.createdAt).toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        </CardBody>
      </Card>
    </>
  );
}
