'use client';

import * as React from 'react';
import { Button } from '@/components/ui';
import { CopyStatus } from './CopyStatus';
import { Inline } from './Inline';
import { assistantSetups, type AssistantId, type AssistantSetup } from './setup';
import { useCopy } from './useCopy';
import copyStyles from './Copy.module.css';
import styles from './AppPicker.module.css';

/** Spread rather than written out: `Button` passes them on to its anchor, but types only what a `<button>` takes. */
const NEW_TAB = { target: '_blank', rel: 'noopener noreferrer' };

/** How far each key moves along the tabs. */
const MOVES: Record<string, (index: number, count: number) => number> = {
  ArrowRight: (index, count) => (index + 1) % count,
  ArrowLeft: (index, count) => (index - 1 + count) % count,
  Home: () => 0,
  End: (_index, count) => count - 1,
};

export interface AppPickerProps {
  /** The server's address, worked out on the server. */
  address: string;
  /** The app whose steps are showing. */
  app: AssistantId;
  onPick: (app: AssistantId) => void;
}

/**
 * Pick an app, copy its setup, follow its steps. Used by `/docs/connect` and by the Integrations page, so
 * the two cannot disagree.
 *
 * @param props - {@link AppPickerProps}
 * @returns The tabs and the chosen app's panel.
 */
export function AppPicker({ address, app, onPick }: AppPickerProps): React.JSX.Element {
  const id = React.useId();
  const tabs = React.useRef<HTMLDivElement | null>(null);
  const setups = assistantSetups(address);
  const chosen = setups.find((setup) => setup.id === app)!;

  const onKeyDown = (event: React.KeyboardEvent): void => {
    const move = MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const next = move(setups.indexOf(chosen), setups.length);
    onPick(setups[next].id);
    tabs.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div className={styles.root}>
      <div ref={tabs} role="tablist" aria-label="Choose your app" className={styles.tabs} onKeyDown={onKeyDown}>
        {setups.map((setup) => (
          <button
            key={setup.id}
            type="button"
            role="tab"
            id={`${id}-${setup.id}`}
            aria-controls={`${id}-panel`}
            aria-selected={setup.id === app}
            tabIndex={setup.id === app ? 0 : -1}
            className={styles.tab}
            onClick={() => onPick(setup.id)}
          >
            {setup.name}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${app}`}>
        <Setup key={app} setup={chosen} />
      </div>
    </div>
  );
}

/**
 * One app's setup.
 *
 * @param props - The app.
 * @returns What to copy, the steps, and a note.
 */
function Setup({ setup }: { setup: AssistantSetup }): React.JSX.Element {
  const shown = React.useRef<HTMLPreElement | null>(null);
  const { state, copy } = useCopy(setup.snippet, shown);
  const copied = state === 'copied';

  return (
    <div className={styles.panel}>
      <div className={styles.box}>
        <pre ref={shown} className={styles.snippet}>
          {setup.snippet}
        </pre>
        <div className={styles.actions}>
          {setup.open ? (
            // Copies too, for anyone whose app opens without the details filled in.
            <Button as="a" href={setup.open.href} {...NEW_TAB} size="lg" onClick={copy} className={styles.action}>
              {setup.open.label}
              <span className={copyStyles.spoken}> (opens in a new tab)</span>
            </Button>
          ) : null}
          <Button variant={setup.open ? 'secondary' : 'primary'} size="lg" onClick={copy} className={styles.action}>
            <span className={copyStyles.label}>
              <span className={copied ? copyStyles.hidden : undefined}>{setup.copyLabel}</span>
              <span className={copied ? undefined : copyStyles.hidden}>Copied</span>
            </span>
          </Button>
          <CopyStatus state={state} />
        </div>
      </div>
      <ol className={styles.steps}>
        {setup.steps.map((step) => (
          <li key={step}>
            <span>
              <Inline text={step} />
            </span>
          </li>
        ))}
      </ol>
      <p className={styles.note}>
        <Inline text={setup.note} />
      </p>
    </div>
  );
}
