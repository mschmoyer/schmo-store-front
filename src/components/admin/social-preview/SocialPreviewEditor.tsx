'use client';

import * as React from 'react';
import { notifications } from '@mantine/notifications';

import { useUnsavedChangesWarning } from '@/components/admin/variants/useUnsavedChangesWarning';

import { CardControls } from './controls/CardControls';
import { ShareTextControls } from './controls/ShareTextControls';
import { PreviewPane } from './preview/PreviewPane';
import { SaveBar } from './SaveBar';
import type { SocialPreviewData } from './types';
import { useSettingsForm } from './useSettingsForm';
import styles from './SocialPreview.module.css';

/**
 * The preview beside the controls that change it.
 *
 * @param props.data - What the editor starts from.
 * @returns The two columns.
 */
export function SocialPreviewEditor({ data }: { data: SocialPreviewData }): React.ReactElement {
  const form = useSettingsForm(data.settings);
  const formElement = React.useRef<HTMLFormElement>(null);
  useUnsavedChangesWarning(form.dirty, 'Leave without saving your link preview?');

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    if (!form.dirty || form.saving) return;
    if (await form.save()) {
      notifications.show({ title: 'Saved', message: 'Link preview saved', color: 'green' });
      return;
    }
    /* After React has marked the refused field. */
    requestAnimationFrame(() =>
      formElement.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  };

  const controls = { settings: form.settings, errors: form.fieldErrors, onChange: form.change };

  return (
    <div className={styles.columns}>
      <div className={styles.previewColumn}>
        <PreviewPane settings={form.settings} defaults={data.defaults} store={data.store} />
      </div>
      <form
        ref={formElement}
        className={styles.controlsColumn}
        onSubmit={(event) => void submit(event)}
      >
        <CardControls data={data} {...controls} />
        <ShareTextControls defaults={data.defaults} {...controls} />
        <SaveBar form={form} storeUrl={data.store.url} />
      </form>
    </div>
  );
}
