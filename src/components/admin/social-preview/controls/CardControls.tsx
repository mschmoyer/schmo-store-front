'use client';

import * as React from 'react';

import { Card, CardBody, CardHeader } from '@/components/ui';
import { SOCIAL_SOURCES, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import { ArtworkControls } from './ArtworkControls';
import { ChoiceGroup, type ChoiceText } from './ChoiceGroup';
import { DesignControls, type DesignControlsProps } from './DesignControls';
import styles from './controls.module.css';

const SOURCES: Record<SocialPreviewSettings['source'], ChoiceText> = {
  generated: {
    label: 'Design it for me',
    hint: 'Made from your logo, colours and products.',
  },
  uploaded: {
    label: 'Use my own artwork',
    hint: 'A finished picture you already have.',
  },
};

/**
 * Everything that changes the picture.
 *
 * @param props - {@link DesignControlsProps}
 * @returns The picture's controls.
 */
export function CardControls(props: DesignControlsProps): React.ReactElement {
  const { settings, errors, onChange } = props;
  return (
    <Card>
      <CardHeader title="Picture" titleAs="h2" />
      <CardBody className={styles.stack}>
        <ChoiceGroup
          legend="Where the picture comes from"
          hideLegend
          look="tiles"
          options={SOCIAL_SOURCES}
          describe={SOURCES}
          value={settings.source}
          error={errors.source}
          onChange={(source) => onChange({ source })}
        />
        {settings.source === 'uploaded' ? (
          <ArtworkControls settings={settings} errors={errors} onChange={onChange} />
        ) : (
          <DesignControls {...props} />
        )}
      </CardBody>
    </Card>
  );
}
