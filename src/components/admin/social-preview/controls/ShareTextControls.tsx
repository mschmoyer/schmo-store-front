'use client';

import * as React from 'react';

import { Card, CardBody, CardHeader } from '@/components/ui';
import { SOCIAL_LIMITS } from '@/lib/social-preview/settings';

import type { ControlGroupProps, SocialPreviewDefaults } from '../types';
import { CountedField } from './CountedField';
import styles from './controls.module.css';

export interface ShareTextControlsProps extends ControlGroupProps {
  defaults: SocialPreviewDefaults;
}

/**
 * The words an app prints next to the picture.
 *
 * @param props - {@link ShareTextControlsProps}
 * @returns The controls.
 */
export function ShareTextControls({
  settings,
  errors,
  defaults,
  onChange,
}: ShareTextControlsProps): React.ReactElement {
  return (
    <Card>
      <CardHeader
        title="Words beside the picture"
        titleAs="h2"
        subtitle="Each app decides how much of this to show."
      />
      <CardBody className={styles.stack}>
        <CountedField
          label="Title"
          value={settings.shareTitle}
          limit={SOCIAL_LIMITS.shareTitle}
          fallback={defaults.shareTitle}
          hint="Most apps show this in bold."
          error={errors.shareTitle}
          onChange={(shareTitle) => onChange({ shareTitle })}
        />
        <CountedField
          label="Description"
          value={settings.shareDescription}
          limit={SOCIAL_LIMITS.shareDescription}
          fallback={defaults.shareDescription}
          hint="Some apps leave this out."
          error={errors.shareDescription}
          multiline
          onChange={(shareDescription) => onChange({ shareDescription })}
        />
      </CardBody>
    </Card>
  );
}
