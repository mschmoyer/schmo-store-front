'use client';

import * as React from 'react';
import { AppPicker } from './AppPicker';
import type { AssistantId } from './setup';

export interface DocsPickerProps {
  address: string;
  /** From `?app=`, so a link can open on the right tab. */
  initial: AssistantId;
}

/**
 * The picker on `/docs/connect`. Keeps the chosen app in the address bar, so it survives a reload and can be
 * sent to somebody.
 *
 * @param props - {@link DocsPickerProps}
 * @returns The picker.
 */
export function DocsPicker({ address, initial }: DocsPickerProps): React.JSX.Element {
  const [app, setApp] = React.useState(initial);

  const pick = (next: AssistantId): void => {
    setApp(next);
    window.history.replaceState(window.history.state, '', `?app=${next}`);
  };

  return <AppPicker address={address} app={app} onPick={pick} />;
}
