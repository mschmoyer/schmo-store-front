import * as React from 'react';
import { LEGAL_DECISIONS, type LegalDecisionKey, type OwnerDecision } from '../data/legal';
import styles from './LegalPage.module.css';

export interface DecisionProps {
  /** Which owner decision to print. */
  name: LegalDecisionKey;
}

/**
 * Prints an owner decision: its wording once decided, or a bracketed prompt until then.
 *
 * @param props - {@link DecisionProps}
 * @returns The wording, the prompt, or nothing when the owner chose to say nothing.
 */
export function Decision({ name }: DecisionProps): React.JSX.Element | null {
  const { prompt, value }: OwnerDecision = LEGAL_DECISIONS[name];
  if (value === null) return <mark className={styles.prompt}>[{prompt}]</mark>;
  return value ? <>{value}</> : null;
}

export default Decision;
