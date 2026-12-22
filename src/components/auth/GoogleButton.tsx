'use client';

import * as React from 'react';
import { IconBrandGoogleFilled } from '@tabler/icons-react';
import { Button } from '@/components/ui';
import styles from './Auth.module.css';

interface GoogleButtonProps {
  /** Same-site path to land on. New accounts always go to the wizard. */
  next?: string;
  /** Button text. @default 'Continue with Google' */
  label?: string;
}

/**
 * Starts a Google sign-in.
 *
 * @param props - {@link GoogleButtonProps}
 * @returns The button, and the reason underneath when it could not start.
 */
export function GoogleButton({ next, label = 'Continue with Google' }: GoogleButtonProps): React.ReactElement {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ next }),
      });
      const body = (await response.json()) as { url?: string; error?: string };
      if (response.ok && body.url) {
        // Stay busy: the page is about to go away.
        window.location.assign(body.url);
        return;
      }
      setError(body.error ?? 'We could not start sign-in. Try again in a moment.');
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    }
    setBusy(false);
  };

  return (
    <div className={styles.stack}>
      <Button
        type="button"
        size="lg"
        fullWidth
        loading={busy}
        leftIcon={<IconBrandGoogleFilled size={18} />}
        onClick={() => void start()}
      >
        {label}
      </Button>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
