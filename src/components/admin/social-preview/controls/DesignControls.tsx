'use client';

import * as React from 'react';

import {
  SOCIAL_LAYOUTS,
  SOCIAL_LIMITS,
  type SocialPreviewSettings,
} from '@/lib/social-preview/settings';

import { visibleSettings } from '../logic';
import type { ControlGroupProps, SocialPreviewData } from '../types';
import { ChoiceGroup, type ChoiceText } from './ChoiceGroup';
import { CountedField } from './CountedField';
import { FocusChoice } from './FocusChoice';
import { GroundChoice } from './GroundChoice';
import { ImageField } from './ImageField';
import { LayoutThumb } from './LayoutThumb';
import { ProductPicker } from './ProductPicker';

const LAYOUTS: Record<SocialPreviewSettings['layout'], ChoiceText> = {
  auto: {
    label: 'Choose for me',
    hint: 'Your products first, then your photo, then words.',
    art: <LayoutThumb layout="auto" />,
  },
  photo: {
    label: 'Photo',
    hint: 'One large picture beside your headline.',
    art: <LayoutThumb layout="photo" />,
  },
  products: {
    label: 'Products',
    hint: 'Up to three things you sell.',
    art: <LayoutThumb layout="products" />,
  },
  poster: {
    label: 'Words only',
    hint: 'Your headline, set large.',
    art: <LayoutThumb layout="poster" />,
  },
};

export interface DesignControlsProps extends ControlGroupProps {
  data: SocialPreviewData;
}

/**
 * Everything that shapes a card we design.
 *
 * @param props - {@link DesignControlsProps}
 * @returns The controls that matter for the chosen layout.
 */
export function DesignControls({ data, ...props }: DesignControlsProps): React.ReactElement {
  const { settings, errors, onChange } = props;
  const { defaults } = data;
  const visible = visibleSettings(settings);

  return (
    <>
      <ChoiceGroup
        legend="Layout"
        look="tiles"
        options={SOCIAL_LAYOUTS}
        describe={LAYOUTS}
        value={settings.layout}
        error={errors.layout}
        onChange={(layout) => onChange({ layout })}
      />
      {visible.has('image') ? (
        <ImageField
          label="Photo"
          noun="photo"
          value={settings.image}
          fallback={defaults.image}
          clearLabel="Use my store's"
          hint="It fills a square, so a square or upright picture loses the least."
          fallbackHint="Using the main picture from your home page."
          error={errors.image}
          onChange={(image) => onChange({ image })}
        />
      ) : null}
      {visible.has('imageFocus') ? <FocusChoice {...props} /> : null}
      {visible.has('productIds') ? (
        <ProductPicker
          products={data.products}
          published={data.publishedProducts}
          chosen={settings.productIds}
          error={errors.productIds}
          onChange={(productIds) => onChange({ productIds })}
        />
      ) : null}
      <GroundChoice {...props} />
      <CountedField
        label="Headline"
        value={settings.headline}
        limit={SOCIAL_LIMITS.headline}
        fallback={defaults.headline}
        hint="The largest words on the card."
        error={errors.headline}
        onChange={(headline) => onChange({ headline })}
      />
      <CountedField
        label="Tagline"
        value={settings.tagline}
        limit={SOCIAL_LIMITS.tagline}
        fallback={defaults.tagline}
        hint="One line under the headline."
        error={errors.tagline}
        multiline
        onChange={(tagline) => onChange({ tagline })}
      />
      <ImageField
        label="Logo"
        noun="logo"
        value={settings.logo}
        fallback={defaults.logo}
        clearLabel="Use my store's"
        hint="A logo with a clear background works best."
        fallbackHint="Using your store's logo."
        fit="contain"
        error={errors.logo}
        onChange={(logo) => onChange({ logo })}
      />
    </>
  );
}
