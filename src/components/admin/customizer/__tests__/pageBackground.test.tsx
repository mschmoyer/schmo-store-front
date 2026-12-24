/**
 * The page background controls: what is offered, what the merchant is told, and what publish says.
 */

import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { resolveTheme, type StorefrontThemeInput } from '@/lib/storefront-theme';

import { contrastFindings, findingsForPath, hasBlockingFinding } from '../contrast/findings';
import { PAGE_BACKGROUND_FIELDS, THEME_GROUPS } from '../rail/themeSchema';
import { ThemeFieldsPanel } from '../rail/ThemeFieldsPanel';
import { diffDocs } from '../state/diff';

const IMAGE = '/api/media/3f2a9c1e-0000-4000-8000-000000000001';

/** Render the panel for a theme and return the spy its edits go to. */
function panel(theme: StorefrontThemeInput): ReturnType<typeof jest.fn> {
  const onChange = jest.fn();
  render(
    <ThemeFieldsPanel
      fields={PAGE_BACKGROUND_FIELDS}
      theme={theme as Record<string, unknown>}
      resolved={resolveTheme(theme) as unknown as Record<string, unknown>}
      onChange={onChange}
      findings={contrastFindings(theme)}
      onApplyFix={() => undefined}
    />,
  );
  return onChange;
}

/** The publish summary for a change from one theme to another. */
const diff = (before: StorefrontThemeInput, after: StorefrontThemeInput) =>
  diffDocs({ theme: before, sections: [] } as never, { theme: after, sections: [] } as never);

describe('the Background image panel', () => {
  it('is in the theme rail, next to the colours', () => {
    const ids = THEME_GROUPS.map((group) => group.id);
    expect(ids.indexOf('page-background')).toBe(ids.indexOf('colors') + 1);
  });

  it('asks for an image before anything else', () => {
    const onChange = panel({});
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeInTheDocument();
    expect(screen.queryByText('Fit')).toBeNull();
    expect(screen.queryByLabelText('Fade into the page colour')).toBeNull();

    fireEvent.change(screen.getByLabelText('Background image'), { target: { value: IMAGE } });
    expect(onChange).toHaveBeenCalledWith('pageBackground.image', IMAGE);
  });

  it('offers a focus for a cropped image and a size for a pattern', () => {
    panel({ pageBackground: { image: IMAGE } });
    expect(screen.getByLabelText('Image focus')).toBeInTheDocument();
    expect(screen.queryByLabelText('Pattern size')).toBeNull();
  });

  it('swaps them when the image repeats', () => {
    panel({ pageBackground: { image: IMAGE, fit: 'tile' } });
    expect(screen.queryByLabelText('Image focus')).toBeNull();
    expect(screen.getByLabelText('Pattern size')).toBeInTheDocument();
  });
});

describe('what the merchant is told', () => {
  const veilNotes = (theme: StorefrontThemeInput) =>
    findingsForPath(contrastFindings(theme), 'pageBackground.veil');

  it('says so when the fade had to be raised, without blocking publish', () => {
    const theme = { pageBackground: { image: IMAGE, veil: 10 } };
    expect(veilNotes(theme)).toHaveLength(1);
    expect(veilNotes(theme)[0].detail).toMatch(/You asked for 10% and your shop uses \d\d%/);
    expect(hasBlockingFinding(contrastFindings(theme))).toBe(false);
  });

  it('is quiet when the fade is enough or there is no image', () => {
    expect(veilNotes({ pageBackground: { image: IMAGE, veil: 90 } })).toHaveLength(0);
    expect(veilNotes({ pageBackground: { veil: 0 } })).toHaveLength(0);
  });

  it('blames the image, not the page colour, for a colour that only fails over the image', () => {
    const note = contrastFindings({
      brand: { surface: '#ffffff', textMuted: '#5f6673' },
      pageBackground: { image: IMAGE, veil: 60 },
    }).find((finding) => finding.path === 'brand.textMuted');
    expect(note?.detail).toMatch(/not over every part of your background image/);
  });
});

describe('the publish summary', () => {
  it('names the image without printing its address', () => {
    const [entry] = diff({}, { pageBackground: { image: IMAGE } });
    expect(entry).toMatchObject({ label: 'Background image', from: 'not set', to: 'your image' });
  });

  it('does not list an image added and removed again', () => {
    expect(diff({}, { pageBackground: { image: '' } })).toHaveLength(0);
  });

  it('still lists a switch turned off', () => {
    expect(diff({}, { header: { sticky: false } })).toHaveLength(1);
  });
});
