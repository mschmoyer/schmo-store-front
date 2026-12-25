'use client';

import * as React from 'react';

import { SOCIAL_FOCUSES, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import type { ControlGroupProps } from '../types';
import { ChoiceGroup, type ChoiceText } from './ChoiceGroup';

const FOCUSES: Record<SocialPreviewSettings['imageFocus'], ChoiceText> = {
  center: { label: 'Center' },
  top: { label: 'Top' },
  bottom: { label: 'Bottom' },
  left: { label: 'Left' },
  right: { label: 'Right' },
};

/**
 * Which part of a cropped picture to keep.
 *
 * @param props - {@link ControlGroupProps}
 * @returns A row of positions.
 */
export function FocusChoice({ settings, errors, onChange }: ControlGroupProps): React.ReactElement {
  return (
    <ChoiceGroup
      legend="Part to keep"
      hint="When the picture is cropped, this part stays in view."
      options={SOCIAL_FOCUSES}
      describe={FOCUSES}
      value={settings.imageFocus}
      error={errors.imageFocus}
      onChange={(imageFocus) => onChange({ imageFocus })}
    />
  );
}
