/**
 * Settings that only apply to some layouts.
 *
 * Hiding a control must never lose what the merchant chose with it, and a
 * condition naming a field or option that does not exist would hide a control
 * for good, with nothing to say so.
 */

import * as React from 'react';
import { render, screen } from '@testing-library/react';

import { SECTION_LIST, SECTION_REGISTRY, isFieldVisible } from '@/lib/storefront-theme';

import { SettingsForm } from '../controls/SettingsForm';
import { draftSavedMessage } from '../state/messages';

const { settingsSchema, defaultSettings } = SECTION_REGISTRY.hero;

/** Render the hero form with some settings changed from their defaults. */
const form = (settings: Record<string, unknown>) =>
  render(
    <SettingsForm
      schema={settingsSchema}
      values={{ ...defaultSettings, ...settings }}
      idPrefix="hero"
      onChange={() => undefined}
    />,
  );

describe('conditional settings', () => {
  it('show only what the current layout uses', () => {
    form({ layout: 'overlay' });
    expect(screen.getByLabelText('Dimming style')).toBeInTheDocument();
    expect(screen.queryByLabelText('Image framing')).toBeNull();
  });

  it('come and go with the layout', () => {
    form({ layout: 'split' });
    expect(screen.getByLabelText('Image framing')).toBeInTheDocument();
    expect(screen.queryByLabelText('Dimming style')).toBeNull();
  });

  it('read an unsaved sibling as its default', () => {
    const framing = settingsSchema.find((field) => field.id === 'imageFrame')!;
    expect(isFieldVisible(framing, {}, settingsSchema)).toBe(true);
  });

  it('only ever depend on a real option of a real select', () => {
    for (const { settingsSchema: schema } of SECTION_LIST) {
      for (const { visibleWhen } of schema) {
        if (!visibleWhen) continue;
        const target = schema.find((field) => field.id === visibleWhen.field);
        const values = target?.options?.map((option) => option.value) ?? [];
        expect(values).toEqual(expect.arrayContaining([...visibleWhen.in]));
      }
    }
  });
});

describe('the draft:saved message', () => {
  it('is the shape the storefront listens for', () => {
    expect(draftSavedMessage('/store/shop?preview=t')).toEqual({
      source: 'rebelshops-customizer',
      type: 'draft:saved',
      payload: '/store/shop?preview=t',
    });
  });
});
