'use client';

import * as React from 'react';
import ApiKeyInput from '@/components/onboarding/ApiKeyInput';
import styles from '@/components/onboarding/Onboarding.module.css';

/** The two ways to connect a store. */
export type ConnectMethod = 'signIn' | 'key';

export interface ShipStationConnectProps {
  /** The way in that is on screen. */
  method: ConnectMethod;
  /** Offers the other way in. Leave it out where there is no other, and nothing is said about one. */
  onSwitch?: (method: ConnectMethod) => void;
  apiKey: string;
  onApiKeyChange: (value: string) => void;
  disabled: boolean;
  /** Put the cursor in the key field as it appears. */
  autoFocus?: boolean;
  /** How the last key failed: a key of `KEY_FAILURE_TITLES`. */
  failure?: string | null;
  /** What this screen has to add, above the link to the other way in. */
  children?: React.ReactNode;
}

/**
 * Connecting ShipStation, with an API key or by signing in. The setup wizard and the Integrations card both
 * render this one, so a merchant who has seen either knows the other. The button belongs to the screen.
 *
 * @param props - {@link ShipStationConnectProps}
 * @returns The way in, and a link to the other one
 */
export function ShipStationConnect({
  method,
  onSwitch,
  apiKey,
  onApiKeyChange,
  disabled,
  autoFocus = false,
  failure = null,
  children,
}: ShipStationConnectProps): React.ReactElement {
  const usingKey = method === 'key';

  return (
    <>
      {usingKey ? (
        <>
          <ApiKeyInput
            value={apiKey}
            onChange={onApiKeyChange}
            autoFocus={autoFocus}
            disabled={disabled}
            hint="Find this in ShipStation under Settings → Account → API Settings."
          />
          {failure === 'invalid_key' || failure === 'forbidden' ? (
            <p className={styles.inlineNote}>
              Keys are account-wide. If you have more than one ShipStation account, check that this
              key came from the one holding the catalog you want to sell.
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className={styles.sectionLabel}>Sign in to ShipStation and approve RebelShops.</p>
          <p className={styles.inlineNote}>
            You’ll go to ShipStation’s own site and come straight back. There’s no key to copy, and we
            never see your password.
          </p>
        </>
      )}

      {children}

      {onSwitch ? (
        <p className={styles.inlineNote}>
          <button
            type="button"
            className={styles.linkButton}
            disabled={disabled}
            onClick={() => onSwitch(usingKey ? 'signIn' : 'key')}
          >
            {usingKey ? 'Sign in to ShipStation instead' : 'Use an API key instead'}
          </button>
        </p>
      ) : null}
    </>
  );
}
