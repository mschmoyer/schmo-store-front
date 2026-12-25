/**
 * @jest-environment node
 */

/** The product tools against a real Postgres: the admin's stock figures, and drafts that stay drafts. */

jest.unmock('@/lib/database/connection');
jest.mock('../../../auth/session', () => ({ requireAuth: jest.fn() }));

import { randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { GET as adminList } from '@/app/api/admin/products/route';
import { requireAuth } from '@/lib/auth/session';
import { readProductVariants, saveProductVariants } from '@/lib/catalog/variants.db';
import { db, getPool } from '@/lib/database/connection';
import { ToolError, type ToolContext, type ToolRecord } from '../../types';
import { productTools } from '../products';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ownerId = randomUUID();
const storeId = randomUUID();
const otherStoreId = randomUUID();
const ORIGIN = 'https://shop.example.test';

const store = { id: storeId, slug: 'mine', name: 'Mine', currency: 'USD' };
const context: ToolContext = {
  principal: {
    kind: 'mcp', connectionId: randomUUID(), userId: ownerId, clientId: 'test', clientName: 'Test',
    scopes: new Set(['products:read', 'products:write']), stores: [store],
  },
  store,
  origin: ORIGIN,
};

interface Found {
  found: number;
  products: {
    name: string;
    sku: string;
    category: string | null;
    status: string;
    price: { cents: number };
    stock: number | null;
    stock_status: string;
    options: { title: string; sku: string; stock: number | null; price: { cents: number }; hidden: boolean }[];
    options_not_shown: number;
    admin_url: string;
  }[];
}
interface Created {
  name: string;
  status: string;
  variants: { title: string | null; sku: string; price: { cents: number } | null }[];
  variants_not_shown: number;
  admin_url: string;
  still_to_do: string;
}

/** Run a tool as the server does: its input and its output both go through its schemas. */
async function call<T>(name: string, args: Record<string, unknown>): Promise<{ data: T; record?: ToolRecord }> {
  const tool = productTools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`no tool called ${name}`);
  const { data, record } = await tool.run(context, tool.input.strict().parse(args));
  return { data: tool.output.strict().parse(data) as T, record };
}
const search = async (args: Record<string, unknown> = {}): Promise<Found> => (await call<Found>('search_products', args)).data;
const create = (args: Record<string, unknown>) => call<Created>('create_product', args);
const names = ({ products }: Found): string[] => products.map(({ name }) => name);

async function addProduct(name: string, over: { sku?: string; store?: string; status?: string; stock?: number; barcode?: string } = {}): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO products (store_id, sku, name, slug, barcode, base_price, sale_price, stock_quantity, track_inventory, status)
     VALUES ($1, $2, $3, $4, $5, 20, 15.50, $6, TRUE, $7::product_status) RETURNING id`,
    [over.store ?? storeId, over.sku ?? randomUUID(), name, randomUUID(), over.barcode ?? null, over.stock ?? 3, over.status ?? 'active']
  );
  return rows[0].id;
}

/** Give a product a size for each entry, with that many units. */
async function addSizes(productId: string, sizes: Record<string, number>, prefix = 'TEE'): Promise<void> {
  const before = (await readProductVariants(storeId, productId))!;
  await saveProductVariants(
    storeId,
    productId,
    {
      version: before.version,
      options: [{ name: 'Size', values: Object.keys(sizes).map((value) => ({ value, swatch: null })) }],
      variants: Object.entries(sizes).map(([size, units], at) => ({
        ...(at === 0 ? { id: before.variants[0].id } : {}),
        options: [size], sku: `${prefix}-${size}`, barcode: `99${at}${units}`, priceCents: 2000 + at * 100, salePriceCents: null,
        costCents: null, weight: null, weightUnit: 'lb' as const, requiresShipping: true, trackInventory: true,
        allowBackorder: false, imageMediaId: null, isActive: size !== 'XL', stock: { from: at === 0 ? 3 : 0, to: units },
      })),
    },
    ownerId
  );
}

const rowOf = async (id: string) => (await db.query<Record<string, unknown>>('SELECT * FROM products WHERE id = $1', [id])).rows[0];
const countProducts = async (): Promise<number> =>
  (await db.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM products WHERE store_id = $1', [storeId])).rows[0].n;

(isLocal ? describe : describe.skip)('the product tools', () => {
  beforeAll(async () => {
    (requireAuth as unknown as { mockResolvedValue(value: unknown): void }).mockResolvedValue({ storeId, userId: ownerId });
    await db.query('INSERT INTO users (id, email, first_name, last_name) VALUES ($1, $2, $3, $3)', [
      ownerId, `products-${ownerId}@example.test`, 'P',
    ]);
    for (const id of [storeId, otherStoreId]) {
      await db.query(
        `INSERT INTO stores (id, owner_id, store_name, store_slug, is_active) VALUES ($1, $2, 'Products', $3, TRUE)`,
        [id, ownerId, `products-${id}`]
      );
    }
  });

  afterEach(async () => {
    for (const table of ['products', 'categories']) {
      await db.query(`DELETE FROM ${table} WHERE store_id = ANY($1::uuid[])`, [[storeId, otherStoreId]]);
    }
  });

  afterAll(async () => {
    await db.query('DELETE FROM stores WHERE owner_id = $1', [ownerId]);
    await db.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await getPool().end();
  });

  describe('search_products', () => {
    it('gives the stock the admin shows, for each option and in all', async () => {
      const tee = await addProduct('Tee');
      await addSizes(tee, { S: 4, M: 0, XL: 7 });
      const mug = await addProduct('Mug', { stock: 9 });
      await db.query('UPDATE products SET track_inventory = FALSE WHERE id = $1', [await addProduct('Card')]);

      const { products } = await search();
      const admin = (await (await adminList(new NextRequest('http://localhost/api/admin/products?limit=50'))).json()) as {
        data: { products: { name: string; stock_quantity: number; stock_status: string; effective_price: number }[] };
      };
      for (const shown of admin.data.products.filter(({ name }) => name !== 'Card')) {
        expect(products.find(({ name }) => name === shown.name)).toMatchObject({
          stock: shown.stock_quantity, stock_status: shown.stock_status, price: { cents: Math.round(shown.effective_price * 100) },
        });
      }
      expect(products.find(({ name }) => name === 'Card')).toMatchObject({ stock: null, stock_status: 'not_tracked' });
      expect(products.find(({ name }) => name === 'Mug')).toMatchObject({
        stock: 9, price: { cents: 1550 }, options: [], admin_url: `${ORIGIN}/admin/products/${mug}`,
      });

      const saved = (await readProductVariants(storeId, tee))!.variants;
      expect(products.find(({ name }) => name === 'Tee')).toMatchObject({
        stock: 11,
        options: saved.map(({ sku, onHand }) => ({ sku, stock: onHand })),
      });
      expect(products.find(({ name }) => name === 'Tee')!.options).toMatchObject([
        { title: 'S', stock: 4, price: { cents: 2000 }, hidden: false },
        { title: 'M', stock: 0, price: { cents: 2100 }, hidden: false },
        { title: 'XL', stock: 7, price: { cents: 2200 }, hidden: true },
      ]);
    });

    it('finds a product by its name, its codes, or the code of any option', async () => {
      const tee = await addProduct('Linen Tee');
      await addSizes(tee, { S: 1, M: 25 });
      await addProduct('Mug', { sku: 'MUG-1', barcode: '0123456789' });
      expect(names(await search({ search: 'linen' }))).toEqual(['Linen Tee']);
      expect(names(await search({ search: 'mug-1' }))).toEqual(['Mug']);
      expect(names(await search({ search: '34567' }))).toEqual(['Mug']);
      expect(names(await search({ search: 'tee-m' }))).toEqual(['Linen Tee']);
      expect(names(await search({ search: '99125' }))).toEqual(['Linen Tee']);
      for (const wildcard of ['%', '_', '\\']) expect((await search({ search: wildcard })).found).toBe(0);
    });

    it('shows what is on sale unless told otherwise', async () => {
      await addProduct('On sale');
      await addProduct('Unfinished', { status: 'draft' });
      await addProduct('Retired', { status: 'archived' });
      expect(names(await search())).toEqual(['On sale']);
      expect(names(await search({ status: 'draft' }))).toEqual(['Unfinished']);
      expect(names(await search({ status: 'all' }))).toEqual(['On sale', 'Retired', 'Unfinished']);
    });

    it('sees one store', async () => {
      await addProduct('Theirs', { store: otherStoreId, sku: 'THEIRS-1' });
      expect(await search({ status: 'all' })).toMatchObject({ found: 0, products: [] });
      expect((await search({ search: 'THEIRS-1' })).found).toBe(0);
    });

    it('is bounded, and never hides the option that was asked for', async () => {
      const big = await addProduct('Big');
      await addSizes(big, Object.fromEntries(Array.from({ length: 230 }, (_, at) => [`${1000 + at}`, 1])), 'BIG');
      const [all] = (await search()).products;
      expect(all.options).toHaveLength(200);
      expect(all.options_not_shown).toBe(30);
      expect((await search({ search: 'big-1229' })).products[0].options[0]).toMatchObject({ sku: 'BIG-1229' });
      await expect(search({ page_size: 51 })).rejects.toThrow();
    });
  });

  describe('create_product', () => {
    it('adds a draft with every combination of its options', async () => {
      await db.query(`INSERT INTO categories (store_id, name, slug) VALUES ($1, 'Bags', 'bags')`, [storeId]);
      const { data, record } = await create({
        name: 'Linen tote', description: 'Holds a week’s shopping.\n\nWashes well.', price_cents: 2800, cost_cents: 900,
        category: 'bags', vendor: 'Loom', weight: { value: 8, unit: 'oz' },
        options: [{ name: 'Color', values: ['Natural', 'Black'] }, { name: 'Size', values: ['S', 'L'] }],
      });
      expect(data).toMatchObject({
        name: 'Linen tote',
        status: 'draft',
        variants: ['Natural / S', 'Natural / L', 'Black / S', 'Black / L'].map((title) => ({
          title, sku: `LINEN-TOTE-${title.toUpperCase().replace(' / ', '-')}`, price: { cents: 2800 },
        })),
        variants_not_shown: 0,
      });
      expect(record?.type).toBe('product');
      expect(data.admin_url).toBe(`${ORIGIN}/admin/products/${record!.id}`);

      expect(await rowOf(record!.id)).toMatchObject({
        store_id: storeId, status: 'draft', is_active: false, stock_quantity: 0, published_at: null, vendor: 'Loom',
        long_description: 'Holds a week’s shopping.\n\nWashes well.', description_html: null, featured_image_url: null,
        gallery_images: [],
      });
      const saved = (await readProductVariants(storeId, record!.id))!;
      expect(saved.variants.map(({ sku, priceCents, costCents, onHand }) => ({ sku, priceCents, costCents, onHand }))).toEqual(
        data.variants.map(({ sku }) => ({ sku, priceCents: 2800, costCents: 900, onHand: 0 }))
      );
      expect((await search({ search: 'Linen tote' })).found).toBe(0);
      expect((await search({ search: 'Linen tote', status: 'draft' })).products[0].category).toBe('Bags');
    });

    it('needs only a name, and says a price is missing', async () => {
      const { data } = await create({ name: 'Salt &amp; Pepper Mill' });
      expect(data).toMatchObject({ name: 'Salt & Pepper Mill', variants: [{ title: null, sku: 'SALT-PEPPER-MILL' }] });
      expect(data.still_to_do).toContain('a price is missing');
    });

    it('makes only the variants it is given', async () => {
      const { data } = await create({
        name: 'Cap', price_cents: 1000, options: [{ name: 'Size', values: ['S', 'M', 'L'] }],
        variants: [{ options: ['S'], sku: 'CAP-SMALL' }, { options: ['L'], price_cents: 1200 }],
      });
      expect(data.variants).toMatchObject([
        { title: 'S', sku: 'CAP-SMALL', price: { cents: 1000 } },
        { title: 'L', sku: 'CAP-L', price: { cents: 1200 } },
      ]);
    });

    it.each([
      ['status', 'active'], ['is_active', true], ['published_at', '2026-01-01'], ['store_id', otherStoreId],
      ['image_url', 'https://evil.test/a.png'], ['images', ['https://evil.test/a.png']], ['featured_image_url', 'x'],
      ['description_html', '<b>x</b>'], ['sourcing_url', 'https://evil.test'], ['stock', 5], ['slug', 'x'],
    ])('has nowhere to put %s', async (key, value) => {
      await expect(create({ name: 'Cap', [key]: value })).rejects.toThrow();
      await expect(
        create({ name: 'Cap', options: [{ name: 'Size', values: ['S'] }], variants: [{ options: ['S'], [key]: value }] })
      ).rejects.toThrow();
      expect(await countProducts()).toBe(0);
    });

    it.each([
      '<img src=x onerror=alert(1)>', '<script>alert(1)</script>', 'Cap </p><b>', '<svg/onload=alert(1)',
      'See https://evil.test', 'www.evil.test', '![x](//evil.test/a.png)', '![x][1]\n\n[1]: //evil.test/a.png',
      'https&#58;//evil.test', 'ww\u200Bw.evil.test',
    ])('refuses %s wherever text goes', async (hostile) => {
      for (const field of ['name', 'description', 'sku', 'barcode', 'vendor', 'product_type', 'category']) {
        await expect(create({ name: 'Cap', [field]: hostile })).rejects.toThrow(/plain text|web addresses/);
      }
      await expect(create({ name: 'Cap', options: [{ name: 'Size', values: [hostile] }] })).rejects.toThrow(/plain text|web addresses/);
      await expect(create({ name: 'Cap', options: [{ name: hostile, values: ['S'] }] })).rejects.toThrow(/plain text|web addresses/);
      expect(await countProducts()).toBe(0);
    });

    it('stores no tag or address that was hidden by escaping it', async () => {
      const { record } = await create({
        name: '&lt;b&gt;Cap&lt;/b&gt;',
        description: '&amp;lt;img src=https://evil.test/a.png onerror=alert(1)&amp;gt;Warm\u202E.',
      });
      expect(await rowOf(record!.id)).toMatchObject({ name: 'Cap', long_description: 'Warm.' });
    });

    it('refuses a SKU in use, whoever has it and however it is written, and adds nothing', async () => {
      const tee = await addProduct('Tee');
      await addSizes(tee, { S: 1, M: 1 });
      const before = await countProducts();
      const sized = { name: 'New', options: [{ name: 'Size', values: ['S', 'M'] }] };
      for (const args of [
        { name: 'New', sku: 'tee-m' },
        { ...sized, sku: 'TEE' },
        { ...sized, variants: [{ options: ['S'], sku: 'NEW-S' }, { options: ['M'], sku: 'TEE-M' }] },
      ]) {
        const refusal = create(args);
        await expect(refusal).rejects.toThrow(ToolError);
        await expect(refusal).rejects.toThrow(/tee-[sm].*Nothing was added/i);
      }
      await expect(
        create({ ...sized, variants: [{ options: ['S'], sku: 'A' }, { options: ['M'], sku: 'a' }] })
      ).rejects.toThrow(/used twice/);
      expect(await countProducts()).toBe(before);
    });

    it('lets another store use the same SKU', async () => {
      await addProduct('Theirs', { store: otherStoreId, sku: 'CAP-1' });
      expect((await create({ name: 'Cap', sku: 'CAP-1' })).data.variants[0].sku).toBe('CAP-1');
    });

    it('steps around SKUs in use when it makes one up', async () => {
      await create({ name: 'Cap' });
      expect((await create({ name: 'Cap' })).data.variants[0].sku).toBe('CAP-2');
      const sized = { name: 'Cap', options: [{ name: 'Size', values: ['2', '3'] }] };
      expect((await create(sized)).data.variants.map(({ sku }) => sku)).toEqual(['CAP-2-2', 'CAP-3']);
    });

    it('explains itself when two requests race for one SKU', async () => {
      const both = await Promise.allSettled([create({ name: 'Cap', sku: 'RACE' }), create({ name: 'Cap', sku: 'RACE' })]);
      const failed = both.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect(failed).toHaveLength(1);
      expect(failed[0].reason).toBeInstanceOf(ToolError);
      expect(await countProducts()).toBe(1);
    });

    it.each([
      ['options that repeat a value', { options: [{ name: 'Size', values: ['S', 's'] }] }, 'listed twice'],
      ['two options of one name', { options: [{ name: 'Size', values: ['S'] }, { name: 'size', values: ['M'] }] }, 'used twice'],
      ['variants without options', { variants: [{ options: ['S'] }] }, 'need options'],
      ['a variant that is not one of the options', { options: [{ name: 'Size', values: ['S'] }], variants: [{ options: ['M'] }] }, 'is not a Size'],
      ['a variant missing a choice', { options: [{ name: 'Size', values: ['S'] }, { name: 'Color', values: ['Red'] }], variants: [{ options: ['S'] }] }, 'every option'],
      ['more combinations than the importer allows', { options: ['A', 'B', 'C'].map((name) => ({ name, values: ['1', '2', '3', '4', '5', '6', '7'] })) }, '343 combinations'],
      ['a category this store does not have', { category: 'Hats' }, 'no categories yet'],
    ])('refuses %s, and adds nothing', async (_what, args, reason) => {
      await expect(create({ name: 'Cap', ...args })).rejects.toThrow(ToolError);
      await expect(create({ name: 'Cap', ...args })).rejects.toThrow(reason);
      expect(await countProducts()).toBe(0);
    });

    it('offers this store’s categories, never another’s', async () => {
      await db.query(`INSERT INTO categories (store_id, name, slug) VALUES ($1, 'Bags', 'bags'), ($2, 'Hats', 'hats')`, [storeId, otherStoreId]);
      const refusal = create({ name: 'Cap', category: 'Hats' });
      await expect(refusal).rejects.toThrow('Some it has: Bags.');
      expect(await countProducts()).toBe(0);
    });
  });
});
