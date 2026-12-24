/** Which of the things that can look like a duplicate each mismatch really is. */

import { describeConflicts, type SkuConflict } from '../skuConflicts';

const record = (id: string, sku: string) => ({ id, sku });
/** A record whose SKU belongs to an item here that is linked elsewhere. */
const held = (id: string, sku: string, linkId: string | null): SkuConflict => ({
  record: record(id, sku), linkedSku: null, holder: { sku, linkId }
});
/** A record linked to an item here that has another SKU. */
const moved = (id: string, sku: string, linkedSku: string): SkuConflict => ({ record: record(id, sku), linkedSku, holder: null });

it('calls a SKU a duplicate only when ShipStation lists it twice, and says so once', () => {
  const list = [record('1', 'HAT001'), record('2', 'hat001'), record('3', 'HAT001')];
  expect(describeConflicts([held('2', 'HAT001', '1'), held('3', 'HAT001', '1')], list, true)).toEqual([
    'ShipStation has 3 products with SKU HAT001 (IDs 1, 2, 3). Give each its own SKU there, or keep only one.'
  ]);
});

it('gives one old link one sentence, whichever half came first', () => {
  const list = [record('100', 'TEE'), record('101', 'TEE-XS')];
  const halves = [moved('100', 'TEE', 'TEE-XS'), held('101', 'TEE-XS', '100')];
  for (const conflicts of [halves, [...halves].reverse()]) {
    expect(describeConflicts(conflicts, list, true)).toEqual([
      "TEE-XS here has an old link to ShipStation's TEE (ID 100). ShipStation's TEE-XS is ID 101. " +
        'Stock and orders go by SKU, so they are not affected.'
    ]);
  }
});

it('says when the linked product is no longer listed, and only when the whole list was read', () => {
  const [conflicts, list] = [[held('2', 'HAT001', '1')], [record('2', 'HAT001')]];
  expect(describeConflicts(conflicts, list, true)).toEqual([
    expect.stringContaining('HAT001 here has an old link to a product ShipStation no longer lists (ID 1).')
  ]);
  expect(describeConflicts(conflicts, list, false)[0]).not.toContain('no longer lists');
});

it('reports a SKU that was changed on one side as stock that has stopped', () => {
  expect(describeConflicts([moved('1', 'NEW', 'OLD')], [record('1', 'NEW')], true)).toEqual([
    'OLD here is NEW in ShipStation, so its stock is not updating. Make them match.'
  ]);
  expect(describeConflicts([moved('1', 'NEW', 'OLD')], [record('1', 'NEW')], false)[0]).not.toContain('stock');
});

it('reports an old link and a real duplicate of the same SKU separately', () => {
  const list = [record('100', 'TEE'), record('101', 'TEE-XS'), record('102', 'TEE-XS')];
  expect(describeConflicts([held('101', 'TEE-XS', '100'), held('102', 'TEE-XS', '100')], list, true)).toEqual([
    expect.stringContaining('ShipStation has 2 products with SKU TEE-XS (IDs 101, 102)'),
    expect.stringContaining('TEE-XS here has an old link')
  ]);
});
