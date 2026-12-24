import * as React from 'react';
import styles from '@/components/onboarding/Onboarding.module.css';

export interface ShipStationConnectedProps {
  /** What we know. Only a live answer from ShipStation makes a connection "good". @default 'ShipStation connected' */
  children?: React.ReactNode;
  /** As the server masked it. Null when the store signed in, which leaves no key to show. */
  maskedKey?: string | null;
  /** Start again with another key. Leave it out where the screen has a button for that. */
  onReplace?: () => void;
}

/** A tick in a circle. */
function CheckMark(): React.ReactElement {
  return (
    <svg viewBox="0 0 14 14" width="14" height="14" fill="none" aria-hidden="true">
      <circle cx="7" cy="7" r="6.2" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M4.3 7.2 6.2 9.1l3.5-3.9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * The row that says a store is connected, and offers to change that.
 *
 * @param props - {@link ShipStationConnectedProps}
 * @returns The row
 */
export function ShipStationConnected({
  children = 'ShipStation connected',
  maskedKey,
  onReplace,
}: ShipStationConnectedProps): React.ReactElement {
  return (
    <div className={styles.connected}>
      <CheckMark />
      <span>{children}</span>
      {maskedKey ? <span className={styles.connectedKey}>{maskedKey}</span> : null}
      {onReplace ? (
        <button type="button" className={styles.replaceLink} onClick={onReplace}>
          Use a new key
        </button>
      ) : null}
    </div>
  );
}
