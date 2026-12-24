'use client';

import * as React from 'react';

import { SOCIAL_GROUNDS, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import type { ControlGroupProps } from '../types';
import { ChoiceGroup, type ChoiceText } from './ChoiceGroup';

const GROUNDS: Record<SocialPreviewSettings['ground'], ChoiceText> = {
  surface: { label: 'Page color' },
  brand: { label: 'Brand color' },
};

/**
 * The card's own colour.
 *
 * @param props - {@link ControlGroupProps}
 * @returns A choice between the store's two colours.
 */
export function GroundChoice({ settings, errors, onChange }: ControlGroupProps): React.ReactElement {
  return (
    <ChoiceGroup
      legend="Background color"
      hint="Both come from your store's design."
      options={SOCIAL_GROUNDS}
      describe={GROUNDS}
      value={settings.ground}
      error={errors.ground}
      onChange={(ground) => onChange({ ground })}
    />
  );
}
