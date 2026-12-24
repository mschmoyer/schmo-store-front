/**
 * The logo and icons panel, and what a change of preset leaves alone.
 */

import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { resolveTheme, type StorefrontThemeInput } from '@/lib/storefront-theme';

import { IdentityPanel } from '../rail/IdentityPanel';
import { customizerReducer, initialState, setIn } from '../state/reducer';

const LOGO = '/api/media/3f2b8c1e-5a4d-4c6b-9e7f-0a1b2c3d4e5f';

/** The panel over a theme it really edits. */
function Editable({ initial = {} }: { initial?: StorefrontThemeInput }): React.ReactElement {
  const [theme, setTheme] = React.useState<Record<string, unknown>>(initial);
  return (
    <IdentityPanel
      theme={theme}
      resolved={resolveTheme(theme) as unknown as Record<string, unknown>}
      storeName="Fernwood Goods"
      defaultTitle="Fernwood Goods"
      onChange={(path, value) => setTheme((current) => setIn(current, path, value))}
      findings={[]}
      onApplyFix={() => {}}
    />
  );
}

it('shows the tab and the phone as they will look', () => {
  render(<Editable />);
  const tab = screen.getByTestId('sample-tab');
  expect(tab).toHaveTextContent('Fernwood Goods');
  expect(tab.querySelector('img')?.getAttribute('src')).toContain('letter=F');

  fireEvent.change(screen.getByLabelText('Browser tab title'), { target: { value: 'Hand-thrown pots' } });
  expect(tab).toHaveTextContent('Hand-thrown pots');
  // A home screen names the shop, not the page.
  expect(screen.getByTestId('sample-app')).toHaveTextContent('Fernwood Goods');
});

it('offers the logo settings only once there is a logo', () => {
  const { unmount } = render(<Editable />);
  expect(screen.queryByLabelText('Logo size')).toBeNull();
  unmount();
  render(<Editable initial={{ identity: { logo: LOGO } }} />);
  expect(screen.getByLabelText('Logo size')).toBeInTheDocument();
});

it('keeps the shop its own through a change of preset', () => {
  const identity = { logo: LOGO, title: 'Hand-thrown pots' };
  const before = initialState({
    theme: { preset: 'studio', brand: { color: '#123456' }, identity },
    sections: [],
    navigation: {},
  });
  const after = customizerReducer(before, { type: 'theme/preset', preset: 'voltage' });
  expect(after.present.theme).toEqual({ version: 1, preset: 'voltage', identity });
});
