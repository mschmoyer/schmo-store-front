import * as React from 'react';
import { Button } from '@/components/ui';
import styles from './ShipStationCard.module.css';

export interface ShipStationOptionsProps {
  /** Left out when nothing can sync, which leaves only disconnecting. */
  onSync?: () => void;
  syncing: boolean;
  busy: boolean;
  onDisconnect: () => void;
}

/**
 * Everything about a connection that is not needed day to day, closed until it is asked for.
 *
 * @param props - {@link ShipStationOptionsProps}
 * @returns The disclosure
 */
export function ShipStationOptions({
  onSync,
  syncing,
  busy,
  onDisconnect,
}: ShipStationOptionsProps): React.ReactElement {
  return (
    <details className={styles.options}>
      <summary>More options</summary>
      <div className={styles.optionsBody}>
        {onSync ? (
          <Button variant="secondary" loading={syncing} disabled={busy} onClick={onSync}>
            Sync now
          </Button>
        ) : null}
        <button type="button" className={styles.disconnect} disabled={busy} onClick={onDisconnect}>
          Disconnect ShipStation
        </button>
      </div>
    </details>
  );
}
