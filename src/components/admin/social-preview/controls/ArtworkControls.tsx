'use client';

import * as React from 'react';
import { IconAlertTriangle } from '@tabler/icons-react';

import { SOCIAL_CARD, SOCIAL_FITS, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import { artworkWarnings, visibleSettings } from '../logic';
import type { ControlGroupProps, PictureSize } from '../types';
import { ChoiceGroup, type ChoiceText } from './ChoiceGroup';
import { FocusChoice } from './FocusChoice';
import { GroundChoice } from './GroundChoice';
import { ImageField } from './ImageField';
import styles from './controls.module.css';

const FITS: Record<SocialPreviewSettings['uploadedFit'], ChoiceText> = {
  cover: { label: 'Crop to fill' },
  contain: { label: 'Show all of it' },
};

/**
 * The merchant's finished artwork, and how it sits on the card.
 *
 * @param props - {@link ControlGroupProps}
 * @returns The controls.
 */
export function ArtworkControls(props: ControlGroupProps): React.ReactElement {
  const { settings, errors, onChange } = props;
  const [measured, setMeasured] = React.useState<{ url: string; size: PictureSize } | null>(null);

  const visible = visibleSettings(settings);
  /* The last picture's size says nothing about one that is still loading. */
  const size = measured?.url === settings.uploadedImage ? measured.size : null;
  const warnings = size ? artworkWarnings(size, settings.uploadedFit) : [];

  return (
    <>
      <div>
        <ImageField
          label="Your artwork"
          noun="artwork"
          value={settings.uploadedImage}
          clearLabel="Remove"
          hint={`Best at ${SOCIAL_CARD.width} × ${SOCIAL_CARD.height} pixels. Keep words away from the edges.`}
          error={errors.uploadedImage}
          onChange={(uploadedImage) => onChange({ uploadedImage })}
          onMeasured={(url, measuredSize) => setMeasured({ url, size: measuredSize })}
        />
        <div role="status">
          {warnings.length > 0 ? (
            <div className={styles.warning}>
              <IconAlertTriangle size={16} aria-hidden="true" />
              <div>
                {warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {visible.has('uploadedFit') ? (
        <ChoiceGroup
          legend="If the shape is different"
          options={SOCIAL_FITS}
          describe={FITS}
          value={settings.uploadedFit}
          error={errors.uploadedFit}
          onChange={(uploadedFit) => onChange({ uploadedFit })}
        />
      ) : null}
      {visible.has('imageFocus') ? <FocusChoice {...props} /> : null}
      {visible.has('ground') ? <GroundChoice {...props} /> : null}
    </>
  );
}
