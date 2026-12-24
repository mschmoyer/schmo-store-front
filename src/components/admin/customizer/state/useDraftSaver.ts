'use client';

/**
 * Autosave, and the promise that no edit is lost.
 *
 * Saves run one at a time and each reads the document when its turn comes, so edits made during a
 * save collapse into the next one, and an older document can never land after a newer one.
 */

import * as React from 'react';
import { notifications } from '@mantine/notifications';

import type { SaveState } from '../chrome/SaveStatus';
import { saveDocument } from './documents';
import { cloneDoc, sameDoc } from './reducer';
import type { CustomizerDoc } from './types';

/** How long after the last edit the draft is written to the database. */
export const AUTOSAVE_DELAY_MS = 900;

export interface DraftSaverOptions {
  /** What the merchant is looking at. */
  present: CustomizerDoc;
  /** What the server last accepted. */
  saved: CustomizerDoc;
  /** True while nothing is loaded to save. */
  paused: boolean;
  /**
   * A save went through.
   * @param doc - The document the server accepted
   * @param previewToken - A fresh preview token, when the save returned one
   */
  onSaved: (doc: CustomizerDoc, previewToken: string | null) => void;
}

export interface DraftSaver {
  saveState: SaveState;
  /** Epoch milliseconds of the last successful save. */
  lastSavedAt: number | null;
  /** Save anything outstanding now. Resolves false when it could not be saved. */
  flush: () => Promise<boolean>;
  /** Say the draft is saved after the server wrote it by another route. */
  markSaved: () => void;
}

/**
 * Keep the draft saved while a document is edited.
 * @param options - {@link DraftSaverOptions}
 * @returns The save status and a way to force a save
 */
export function useDraftSaver({
  present,
  saved,
  paused,
  onSaved,
}: DraftSaverOptions): DraftSaver {
  const [saveState, setSaveState] = React.useState<SaveState>('idle');
  const [lastSavedAt, setLastSavedAt] = React.useState<number | null>(null);

  const latest = React.useRef({ present, onSaved });
  const accepted = React.useRef(saved);
  const queue = React.useRef<Promise<boolean>>(Promise.resolve(true));

  React.useEffect(() => {
    latest.current = { present, onSaved };
  });
  React.useEffect(() => {
    accepted.current = saved;
  }, [saved]);

  const markSaved = React.useCallback((): void => {
    setLastSavedAt(Date.now());
    setSaveState('saved');
  }, []);

  const flush = React.useCallback((): Promise<boolean> => {
    const saveLatest = async (): Promise<boolean> => {
      const doc = cloneDoc(latest.current.present);
      if (sameDoc(doc, accepted.current)) return true;
      setSaveState('saving');
      try {
        const token = await saveDocument(doc, accepted.current);
        accepted.current = doc;
        latest.current.onSaved(doc, token);
        markSaved();
        return true;
      } catch (error) {
        setSaveState('error');
        notifications.show({
          color: 'red',
          title: 'Could not save your draft',
          message:
            error instanceof Error
              ? error.message
              : 'Your changes are still here, but they have not reached the server.',
        });
        return false;
      }
    };
    queue.current = queue.current.then(saveLatest);
    return queue.current;
  }, [markSaved]);

  const unsaved = !sameDoc(present, saved);

  React.useEffect(() => {
    if (paused) return undefined;
    if (!unsaved) {
      // Undoing back to what is saved leaves nothing to save.
      setSaveState((state) => (state === 'dirty' ? 'saved' : state));
      return undefined;
    }
    setSaveState('dirty');
    const timer = window.setTimeout(() => void flush(), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [present, unsaved, paused, flush]);

  // Following a link inside the admin unmounts this without a `beforeunload`, and would otherwise
  // drop whatever the timer had not got to.
  React.useEffect(() => () => void flush(), [flush]);

  // A merchant closing the tab mid-save should be warned; one who has been
  // saved should not be nagged.
  React.useEffect(() => {
    if (!unsaved) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [unsaved]);

  return { saveState, lastSavedAt, flush, markSaved };
}
