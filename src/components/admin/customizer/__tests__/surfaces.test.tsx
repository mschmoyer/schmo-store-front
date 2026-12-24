/**
 * Surfaces in the editor: setting one up, seeing its colours, and being told when one was adjusted.
 */

import * as React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import {
  contrastRatio,
  resolveTheme,
  surfaceTokens,
  type StorefrontThemeInput,
} from '@/lib/storefront-theme';

import { contrastFindings, findingsForPath, hasBlockingFinding } from '../contrast/findings';
import { SettingsForm } from '../controls/SettingsForm';
import { ThemeProvider } from '../controls/ThemeContext';
import { suggestSurface } from '../rail/surface-suggestions';
import { SurfacesPanel } from '../rail/SurfacesPanel';
import { ThemeFieldsPanel } from '../rail/ThemeFieldsPanel';
import { FOOTER_FIELDS, HEADER_FIELDS } from '../rail/themeSchema';
import { setIn } from '../state/reducer';

const DARK = {
  brand: { surface: '#0c1f33', surfaceRaised: '#15304c', text: '#eef4fb', color: '#e8842a', scheme: 'dark' },
} satisfies StorefrontThemeInput;

/** The surfaces panel over a theme it really edits. */
function Editable({ initial }: { initial: StorefrontThemeInput }): React.ReactElement {
  const [theme, setTheme] = React.useState<Record<string, unknown>>(initial);
  return (
    <SurfacesPanel
      theme={theme}
      resolved={resolveTheme(theme) as unknown as Record<string, unknown>}
      onChange={(path, value) => setTheme((current) => setIn(current, path, value))}
      findings={contrastFindings(theme)}
      onApplyFix={({ path, value }) => setTheme((current) => setIn(current, path, value ?? undefined))}
    />
  );
}

const block = (name: string) => within(screen.getByRole('region', { name }));

describe('the Surfaces panel', () => {
  it('starts a surface in one click and can put it back', () => {
    render(<Editable initial={DARK} />);
    expect(screen.queryByRole('img', { name: 'Sample of Surface one' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Set up Surface one/ }));
    expect(screen.getByRole('img', { name: 'Sample of Surface one' })).toBeInTheDocument();
    expect(block('Surface one').getByRole('heading')).toHaveFocus();
    expect(block('Surface one').getByLabelText('Background')).toHaveValue(
      suggestSurface(resolveTheme(DARK), 'one'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove Surface one' }));
    expect(screen.getByRole('button', { name: /Set up Surface one/ })).toBeInTheDocument();
  });

  it('shows an unset colour as automatic, and offers the way back once it is chosen', () => {
    render(<Editable initial={DARK} />);
    const card = block('Card');
    const text = card.getByLabelText('Text');
    expect(text).toHaveValue('');
    expect(text).toHaveAttribute('placeholder', 'Automatic');
    expect(card.queryByRole('button', { name: 'Back to automatic' })).toBeNull();

    fireEvent.change(text, { target: { value: '#ffffff' } });
    fireEvent.click(card.getByRole('button', { name: 'Back to automatic' }));
    expect(card.getByLabelText('Text')).toHaveValue('');
  });

  it('paints the sample in the colours the shop will use, not the ones typed', () => {
    const theme = { ...DARK, surfaces: { one: { background: '#f6efdf', text: '#c9c2b2' } } };
    render(<Editable initial={theme} />);
    const used = screen
      .getByRole('img', { name: 'Sample of Surface one' })
      .style.getPropertyValue('--_text');
    expect(used).toBe(surfaceTokens(resolveTheme(theme), 'one')?.text);
    expect(contrastRatio(used, '#f6efdf')).toBeGreaterThanOrEqual(4.5);
  });

  it('suggests something visible on light and dark shops', () => {
    for (const theme of [{}, DARK, { brand: { color: '#ffffff', surface: '#ffffff' } }]) {
      const resolved = resolveTheme(theme as StorefrontThemeInput);
      for (const id of ['one', 'two'] as const) {
        expect(contrastRatio(suggestSurface(resolved, id), resolved.brand.surface)).toBeGreaterThan(1.05);
      }
    }
  });
});

describe('choosing a surface', () => {
  const resolved = resolveTheme(DARK) as unknown as Record<string, unknown>;
  const names = (select: HTMLElement) =>
    within(select).getAllByRole('option').map((option) => option.textContent);

  it('offers the header and footer only surfaces that exist', () => {
    for (const fields of [HEADER_FIELDS, FOOTER_FIELDS]) {
      const { unmount } = render(
        <ThemeFieldsPanel
          fields={fields}
          theme={DARK}
          resolved={resolved}
          onChange={() => undefined}
          findings={[]}
          onApplyFix={() => undefined}
        />,
      );
      expect(names(screen.getByLabelText('Colour'))).not.toContain('Surface one');
      expect(screen.getByText(/Set up more colours under Surfaces/)).toBeInTheDocument();
      unmount();
    }
  });

  it('says so on a section when the surface has no colour yet, and leads to where to set it', () => {
    const onOpenSurfaces = jest.fn();
    const field = {
      id: 'tone',
      label: 'Section color',
      type: 'select' as const,
      default: 'default',
      options: ['default', 'card', 'one', 'two'].map((value) => ({ value, label: value })),
    };
    render(
      <ThemeProvider value={{ theme: resolveTheme(DARK), onOpenSurfaces }}>
        <SettingsForm schema={[field]} values={{ tone: 'one' }} idPrefix="s" onChange={() => undefined} />
      </ThemeProvider>,
    );
    expect(names(screen.getByLabelText('Section color'))).toContain('one (not set up yet)');
    fireEvent.click(screen.getByRole('button', { name: 'Set up Surface one' }));
    expect(onOpenSurfaces).toHaveBeenCalled();
  });
});

describe('what the merchant is told about a surface', () => {
  const PAPER = '#f6efdf';
  const pale = { background: PAPER, text: '#d8d0c0', accent: '#e8c56a', note: '#e0d3a8' };

  it.each(['text', 'accent', 'note'])('says when its %s was adjusted, and adopting it settles it', (key) => {
    const theme = { surfaces: { one: { background: PAPER, [key]: pale[key as keyof typeof pale] } } };
    const path = `surfaces.one.${key}`;
    const [finding, ...others] = findingsForPath(contrastFindings(theme), path);
    expect(others).toHaveLength(0);
    expect(finding).toMatchObject({ level: 'adjusted', title: 'Adjusted for readability' });
    expect(contrastRatio(finding.to!, PAPER)).toBeGreaterThanOrEqual(4.5);

    const adopted = setIn(theme, path, finding.fix!.value);
    expect(findingsForPath(contrastFindings(adopted), path)).toHaveLength(0);
  });

  it('is quiet about colours used as chosen, and about a surface that is not set up', () => {
    const quiet = contrastFindings({
      surfaces: { one: { background: PAPER, text: '#1c2430' }, two: { text: PAPER } },
    });
    expect(quiet.filter(({ path }) => path.startsWith('surfaces'))).toHaveLength(0);
  });

  it('never blocks a light card on a dark page, or the reverse', () => {
    const light = { brand: { ...DARK.brand, surfaceRaised: PAPER } };
    const dark = { brand: { surface: '#ffffff', text: '#14181f', surfaceRaised: '#101820' } };
    for (const theme of [light, dark, { ...light, surfaces: { card: pale } }]) {
      expect(hasBlockingFinding(contrastFindings(theme as StorefrontThemeInput))).toBe(false);
    }
  });
});
