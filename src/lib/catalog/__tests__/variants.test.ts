import {
  MAX_VARIANTS, allCombinations, chooseValue, combinationKey, findVariant, openingSelection, valueStates,
  type StorefrontVariant,
} from '../variants';
import { saveVariantsSchema } from '../variant-schema';

const variant = (options: string[], available = true): StorefrontVariant => ({
  id: options.join('-'), sku: options.join('-'), options, priceCents: 2000, compareAtCents: null,
  available, stock: available ? 3 : 0, backorder: false, imageUrl: null,
});
const option = (name: string, ...values: string[]) => ({
  name, values: values.map((value) => ({ value, swatch: null })),
});
const SIZE = option('Size', 'L', 'XL');
const COLOR = option('Color', 'Black', 'White');

describe('combinations', () => {
  it('lists every one, first option slowest', () => {
    expect(allCombinations([SIZE, COLOR])).toEqual([['L', 'Black'], ['L', 'White'], ['XL', 'Black'], ['XL', 'White']]);
    expect(allCombinations([])).toEqual([]);
  });

  it('refuses more than the limit without building them', () => {
    const many = option('N', ...Array.from({ length: MAX_VARIANTS }, (_, at) => String(at)));
    expect(allCombinations([many])).toHaveLength(MAX_VARIANTS);
    expect(() => allCombinations([many, many, many])).toThrow('The limit is 2,048');
  });

  it('is not fooled by separators in what a merchant types', () => {
    expect(combinationKey(['Red/Blue'])).not.toBe(combinationKey(['Red', 'Blue']));
    expect(combinationKey(['a | b', 'c'])).not.toBe(combinationKey(['a', 'b | c']));
    expect(combinationKey([' Green'])).toBe(combinationKey(['green']));
  });
});

describe('choosing', () => {
  const variants = [variant(['L', 'Black']), variant(['XL', 'Black'], false), variant(['XL', 'White'])];

  it('finds a variant only for a complete choice that exists', () => {
    expect(findVariant(variants, ['XL', 'White'])?.id).toBe('XL-White');
    expect(findVariant(variants, ['L', null])).toBeNull();
    expect(findVariant(variants, ['L', 'White'])).toBeNull();
  });

  it('tells sold out from never made, judging by the other options only', () => {
    const states = (at: number, selection: (string | null)[]) =>
      valueStates([SIZE, COLOR][at], at, variants, selection).map((entry) => entry.state);
    expect(states(0, ['L', 'Black'])).toEqual(['available', 'sold-out']);
    expect(states(1, ['L', 'Black'])).toEqual(['available', 'missing']);
    expect(states(0, [null, null])).toEqual(['available', 'available']);
  });

  it('keeps the value pressed and clears only what does not go with it', () => {
    expect(chooseValue(variants, ['XL', 'Black'], 1, 'White')).toEqual(['XL', 'White']);
    expect(chooseValue(variants, ['L', 'Black'], 1, 'White')).toEqual([null, 'White']);
    const split = [variant(['L', 'Black']), variant(['XL', 'White'])];
    expect(chooseValue(split, ['L', 'Black'], 0, 'XL')).toEqual(['XL', null]);
  });

  it('opens on a linked variant, sold out or not, and never picks a size for anyone', () => {
    expect(openingSelection([SIZE, COLOR], variants, 'XL-Black')).toEqual(['XL', 'Black']);
    expect(openingSelection([SIZE, COLOR], variants, 'gone')).toEqual([null, null]);
    expect(openingSelection([SIZE, option('Color', 'Black')], variants, null)).toEqual([null, 'Black']);
  });
});

describe('what a save may contain', () => {
  const row = (options: string[], over = {}) => ({
    options, sku: options.join('-') || 'ONE', barcode: null, priceCents: 2000, salePriceCents: null, costCents: null,
    weight: null, weightUnit: 'lb', requiresShipping: true, trackInventory: true, allowBackorder: false,
    imageMediaId: null, isActive: true, ...over,
  });
  const problems = (options: unknown[], variants: unknown[]) => {
    const result = saveVariantsSchema.safeParse({ version: 'v', options, variants });
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
  };

  it('accepts any id Postgres can store, not only RFC 9562 ones', () => {
    const id = '11111111-1111-1111-1111-111111111111';
    expect(problems([SIZE], [row(['L'], { id, imageMediaId: id })])).toEqual([]);
    expect(problems([SIZE], [row(['L'], { id: 'nope' })])).not.toEqual([]);
  });

  it('accepts some of the combinations, in any order', () => {
    expect(problems([SIZE, COLOR], [row(['XL', 'White']), row(['L', 'Black'])])).toEqual([]);
  });

  it.each([
    ['a fourth option', [SIZE, COLOR, option('Fit', 'Slim'), option('Neck', 'V')], [row(['L', 'Black', 'Slim', 'V'])], 'at most 3 options'],
    ['a value the option does not have', [SIZE], [row(['XXL'])], '"XXL" is not a Size'],
    ['a missing value', [SIZE, COLOR], [row(['L'])], 'a value for every option'],
    ['one combination twice', [SIZE], [row(['L']), row(['L'], { sku: 'B' })], 'L is listed twice'],
    ['one SKU twice, ignoring case', [SIZE], [row(['L'], { sku: 'a' }), row(['XL'], { sku: 'A' })], 'used twice'],
    ['two options of one name', [SIZE, option('size', 'S')], [row(['L', 'S'])], 'used twice'],
    ['one value twice', [option('Size', 'L', 'l')], [row(['L'])], 'listed twice'],
    ['a sale above the price', [SIZE], [row(['L'], { salePriceCents: 2000 })], 'below the price'],
    ['a fraction of a cent', [SIZE], [row(['L'], { priceCents: 19.99 })], 'int'],
    ['a blank SKU', [SIZE], [row(['L'], { sku: ' ' })], 'needs a SKU'],
    ['something that is not a color', [{ name: 'C', values: [{ value: 'x', swatch: 'url(evil)' }] }], [row(['x'])], 'hex color'],
    ['several variants with no options', [], [row([]), row([], { sku: 'B' })], 'Add an option'],
  ])('refuses %s', (_name, options, variants, message) => {
    expect(problems(options, variants).join('\n')).toContain(message);
  });
});
