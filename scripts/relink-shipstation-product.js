#!/usr/bin/env node
/**
 * Point one item at the right ShipStation product, after a sync said its link is old.
 *
 *   DATABASE_URL=... node scripts/relink-shipstation-product.js \
 *     --store <slug or id> --sku <SKU> --from <old ID> --to <new ID>            # show only
 *   ... --confirm                                                              # do it
 *
 * The IDs come from the sync's warning. Writes `shipstation_product_id` on that one item and nothing
 * else, and refuses when the item is no longer linked to `--from` or `--to` belongs to another item.
 * Read "Repairing an old link" in docs/shipstation-links.md first: `--from` becomes free, and the next
 * sync imports it as a new product if ShipStation still lists it.
 */

const { Client } = require('pg');

const USAGE =
  'Usage: DATABASE_URL=... node scripts/relink-shipstation-product.js '
  + '--store <slug or id> --sku <SKU> --from <old ID> --to <new ID> [--confirm]';

/**
 * Read the arguments.
 *
 * @param {string[]} argv - Arguments after the script name.
 * @returns {{store: string, sku: string, from: string, to: string, confirm: boolean}} Options.
 */
function parseArgs(argv) {
  const out = { confirm: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--confirm') out.confirm = true;
    else if (['--store', '--sku', '--from', '--to'].includes(argv[i])) out[argv[i].slice(2)] = (argv[++i] ?? '').trim();
    else throw new Error(`Unknown argument: ${argv[i]}\n${USAGE}`);
  }
  if (!out.store || !out.sku || !out.from || !out.to) throw new Error(USAGE);
  return out;
}

/**
 * Move one link, or show what would move.
 *
 * @param {Pick<import('pg').Client, 'query'>} client - A single connection, not a pool.
 * @param {ReturnType<typeof parseArgs>} options - What to move.
 * @returns {Promise<{item: string, written: boolean}>} The item, and whether it was changed.
 * @throws When anything is not as the options say. Nothing is written then.
 */
async function relink(client, { store, sku, from, to, confirm }) {
  if (from === to) throw new Error('--from and --to are the same ID.');
  await client.query('BEGIN');
  try {
    const stores = await client.query('SELECT id FROM stores WHERE store_slug = $1 OR id::text = $1', [store]);
    if (stores.rows.length !== 1) throw new Error(`No store "${store}".`);
    const storeId = stores.rows[0].id;

    const { rows: [item] } = await client.query(
      `SELECT v.id, v.product_id, v.sku, v.title, p.name, v.shipstation_product_id AS link,
              EXISTS (SELECT 1 FROM product_options o
                       WHERE o.product_id = p.id AND o.store_id = p.store_id) AS has_options
         FROM product_variants v
         JOIN products p ON p.id = v.product_id AND p.store_id = v.store_id
        WHERE v.store_id = $1 AND lower(v.sku) = lower($2)
          FOR UPDATE OF p`,
      [storeId, sku]
    );
    if (!item) throw new Error(`No item with SKU ${sku} in that store.`);
    if (item.link !== from) {
      throw new Error(`${item.sku} is linked to ${item.link ?? 'nothing'}, not ${from}. Sync again and use the IDs it gives.`);
    }
    const { rows: [other] } = await client.query(
      'SELECT sku FROM product_variants WHERE store_id = $1 AND shipstation_product_id = $2 LIMIT 1',
      [storeId, to]
    );
    if (other) throw new Error(`${to} is already linked to ${other.sku}.`);

    // Without options the product owns the link and a trigger copies it to the variant.
    await client.query(
      item.has_options
        ? `UPDATE product_variants SET shipstation_product_id = $4::text, updated_at = NOW()
            WHERE id = $1 AND store_id = $2 AND shipstation_product_id = $3::text`
        : `UPDATE products SET shipstation_product_id = $4::text, updated_at = NOW()
            WHERE id = $1 AND store_id = $2 AND shipstation_product_id = $3::text`,
      [item.has_options ? item.id : item.product_id, storeId, from, to]
    );
    await client.query(confirm ? 'COMMIT' : 'ROLLBACK');
    return { item: `${item.sku} (${item.has_options ? `${item.name}, ${item.title}` : item.name})`, written: confirm };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) throw new Error(USAGE);
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { item, written } = await relink(client, options);
    console.log(`${item}: ShipStation ID ${options.from} -> ${options.to}`);
    console.log(
      written
        ? `Done. If ShipStation still lists ${options.from}, the next sync imports it as a new product.`
        : 'Nothing changed. Add --confirm to write it.'
    );
  } finally {
    await client.end();
  }
}

module.exports = { parseArgs, relink };

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
