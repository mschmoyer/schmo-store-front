'use client';

import * as React from 'react';
import { COPY_MESSAGES, type CopyState } from './useCopy';
import styles from './Copy.module.css';

export interface CopyStatusProps {
  state: CopyState;
}

/**
 * Says how a copy went. Always on the page, because a live region that arrives with its words is not read
 * out. Success is spoken only, since the button already shows it.
 *
 * @param props - {@link CopyStatusProps}
 * @returns The live region.
 */
export function CopyStatus({ state }: CopyStatusProps): React.JSX.Element {
  return (
    <span role="status" className={state === 'selected' ? styles.refused : styles.spoken}>
      {COPY_MESSAGES[state]}
    </span>
  );
}
