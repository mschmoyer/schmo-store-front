'use client';

import * as React from 'react';
import { Button, Checkbox, Input } from '@/components/ui';
import styles from './Auth.module.css';

interface DevUser {
  email: string;
  storeName: string | null;
  isAdmin: boolean;
}

interface DevLoginProps {
  /** Same-site path to land on. */
  next?: string;
}

/**
 * Sign in as any local account without Google.
 *
 * Rendered only where the server says the route exists (`isDevLoginEnabled`), which is never in a
 * production build.
 *
 * @param props - {@link DevLoginProps}
 * @returns The development sign-in panel.
 */
export function DevLogin({ next }: DevLoginProps): React.ReactElement {
  const [users, setUsers] = React.useState<DevUser[]>([]);
  const [email, setEmail] = React.useState('');
  const [mfa, setMfa] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    void fetch('/api/auth/dev-login')
      .then((response) => response.json())
      .then((body: { users?: DevUser[] }) => setUsers(body.users ?? []))
      .catch(() => setError('Could not list local accounts.'));
  }, []);

  const signIn = async (address: string): Promise<void> => {
    setError(null);
    const response = await fetch('/api/auth/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: address, next, mfa }),
    });
    const body = (await response.json()) as { url?: string; error?: string };
    if (response.ok && body.url) window.location.assign(body.url);
    else setError(body.error ?? 'Sign-in failed.');
  };

  return (
    <section className={styles.dev} aria-label="Development sign-in">
      <p className={styles.devTitle}>Development only</p>
      <ul className={styles.devList}>
        {users.map((user) => (
          <li key={user.email}>
            <Button variant="secondary" size="sm" fullWidth onClick={() => void signIn(user.email)}>
              {user.email}
              {user.isAdmin ? ' (operator)' : ''}
            </Button>
          </li>
        ))}
      </ul>
      <form
        className={styles.stack}
        onSubmit={(event) => {
          event.preventDefault();
          void signIn(email);
        }}
      >
        <Input
          label="Any email"
          hint="A new address behaves like a first Google sign-in."
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <Checkbox
          label="Skip two-step verification"
          checked={mfa}
          onChange={(event) => setMfa(event.currentTarget.checked)}
        />
        <Button type="submit" variant="secondary" size="sm" disabled={!email}>
          Sign in as this email
        </Button>
      </form>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
