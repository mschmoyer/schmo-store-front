'use client';

import * as React from 'react';
import { CopyStatus } from './CopyStatus';
import { useCopy } from './useCopy';
import styles from './AskCards.module.css';

/**
 * Questions to paste into an assistant, one press each.
 *
 * @param props - The questions.
 * @returns A grid of cards.
 */
export function AskCards({ questions }: { questions: readonly string[] }): React.JSX.Element {
  return (
    <ul className={styles.grid}>
      {questions.map((question) => (
        <AskCard key={question} question={question} />
      ))}
    </ul>
  );
}

/**
 * One question. The whole card is the button.
 *
 * @param props - The question.
 * @returns The card.
 */
function AskCard({ question }: { question: string }): React.JSX.Element {
  const shown = React.useRef<HTMLSpanElement | null>(null);
  const { state, copy } = useCopy(question, shown);

  return (
    <li>
      <button type="button" className={styles.card} data-copied={state === 'copied' || undefined} onClick={copy}>
        <span ref={shown}>{question}</span>
        <span className={styles.action}>{state === 'copied' ? 'Copied' : 'Copy'}</span>
      </button>
      <CopyStatus state={state} />
    </li>
  );
}
