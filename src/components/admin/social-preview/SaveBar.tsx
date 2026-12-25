'use client';

import * as React from 'react';
import { IconAlertCircle } from '@tabler/icons-react';

import { Button } from '@/components/ui';

import { hiddenErrors } from './logic';
import { SavedNote } from './SavedNote';
import type { SettingsForm } from './useSettingsForm';
import styles from './SocialPreview.module.css';

export interface SaveBarProps {
  form: SettingsForm;
  storeUrl: string;
}

/**
 * Save and reset, always in reach at the bottom of the window.
 *
 * What a save did or did not do is said here too, next to the button that asked for it.
 *
 * @param props - {@link SaveBarProps}
 * @returns The bar.
 */
export function SaveBar({ form, storeUrl }: SaveBarProps): React.ReactElement {
  return (
    <div className={styles.saveBar}>
      {form.justSaved ? <SavedNote storeUrl={storeUrl} onDismiss={form.dismissSaved} /> : null}
      {form.error ? (
        <p className={styles.saveError} role="alert">
          <IconAlertCircle size={16} aria-hidden="true" />
          <span>{[form.error, ...hiddenErrors(form.settings, form.fieldErrors)].join(' ')}</span>
        </p>
      ) : null}
      <div className={styles.saveRow}>
        <p className={styles.saveState} role="status">
          {form.dirty ? 'Unsaved changes' : null}
        </p>
        <Button variant="secondary" disabled={form.automatic || form.saving} onClick={form.reset}>
          Reset to automatic
        </Button>
        <Button type="submit" disabled={!form.dirty} loading={form.saving}>
          Save
        </Button>
      </div>
    </div>
  );
}
