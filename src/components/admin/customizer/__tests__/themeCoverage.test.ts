/**
 * Every setting a theme can store has to be somewhere a merchant can find it.
 *
 * Thirty settings once shipped with no control at all, and nothing noticed. A new path in the schema
 * now fails here until it has a control, a name in the publish summary, and only options that save.
 */

import type { ZodTypeAny } from 'zod';

import { storefrontThemeInputSchema } from '@/lib/storefront-theme';

import { SETTING_CONTROLS, controlFor } from '../controls/registry';
import { FONT_FIELDS, THEME_GROUPS } from '../rail/themeSchema';
import { THEME_FIELDS, diffDocs } from '../state/diff';
import { setIn } from '../state/reducer';

/** Paths with a panel of their own instead of a schema entry. */
const OWN_PANEL = ['preset', 'custom.css'];
/** Not a choice: the format of the document. */
const NOT_EDITABLE = ['version'];

/** Every leaf path of a Zod object. */
function leaves(schema: ZodTypeAny, prefix = ''): string[] {
  let inner = schema as ZodTypeAny & { unwrap?: () => ZodTypeAny; shape?: Record<string, ZodTypeAny> };
  while (!inner.shape && inner.unwrap) inner = inner.unwrap() as typeof inner;
  if (!inner.shape) return [prefix];
  return Object.entries(inner.shape).flatMap(([key, child]) =>
    leaves(child, prefix ? `${prefix}.${key}` : key),
  );
}

const PATHS = leaves(storefrontThemeInputSchema);
const DESCRIPTORS = THEME_GROUPS.flatMap((group) => group.fields);
const EDITABLE = [...DESCRIPTORS.map(({ path }) => path), ...FONT_FIELDS.map(({ path }) => path)];

describe('every theme setting', () => {
  it('is found by the walk at all', () => {
    expect(PATHS).toEqual(expect.arrayContaining(['surfaces.one.note', 'header.announcement.text']));
    expect(PATHS.length).toBeGreaterThan(60);
  });

  it('has a control', () => {
    const missing = PATHS.filter(
      (path) => ![...EDITABLE, ...OWN_PANEL, ...NOT_EDITABLE].includes(path),
    );
    expect(missing).toEqual([]);
  });

  it('is a real path wherever a control writes', () => {
    expect(EDITABLE.filter((path) => !PATHS.includes(path))).toEqual([]);
  });

  it('has a name in the publish summary', () => {
    const named = THEME_FIELDS.map(({ path }) => path);
    const missing = PATHS.filter(
      (path) => !named.includes(path) && path !== 'custom.css' && !NOT_EDITABLE.includes(path),
    );
    expect(missing).toEqual([]);
  });
});

describe('every option offered', () => {
  const offers = DESCRIPTORS.flatMap(({ path, field, coerce }) =>
    (field.options ?? []).map((option) => ({ path, value: option.value, coerce })),
  );

  it.each(offers)('$path = $value saves', ({ path, value, coerce }) => {
    const theme = setIn({}, path, coerce ? coerce(value) : value);
    expect(storefrontThemeInputSchema.safeParse(theme).success).toBe(true);
  });

  it('reads as words in the publish summary, not as a stored value', () => {
    const summary = diffDocs(
      { theme: { shape: { rules: 'solid' } }, sections: [] },
      { theme: { shape: { rules: 'dashed' }, cards: { style: 'paper' } }, sections: [] },
    );
    expect(summary).toEqual([
      expect.objectContaining({ label: 'Dividing lines', from: 'Solid', to: 'Dashed' }),
      expect.objectContaining({ label: 'Card style', from: 'Standard', to: 'Paper' }),
    ]);
  });
});

it('draws a control for every field type', () => {
  for (const { field } of DESCRIPTORS) expect(controlFor(field)).toBeDefined();
  expect(Object.values(SETTING_CONTROLS).every(Boolean)).toBe(true);
});
