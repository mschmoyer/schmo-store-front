#!/usr/bin/env node
/**
 * Prove that migration 047 upgrades a database shaped like production, not only a clean one.
 *
 * Every other migration check starts from an empty database. Production did not: an earlier version of
 * variants had left a constraint where a clean build has an index of the same name, and 047 failed its
 * first deploy on it. This builds that shape, puts rows in it, runs the real migration runner, and
 * checks that the rows are untouched and the rules 047 promises hold.
 *
 * Creates and drops its own database, and refuses to run against anything but this machine.
 *
 * Usage: DATABASE_URL=postgresql://...@127.0.0.1:5432/any node database/verify-legacy-upgrade.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('pg');

const FIRST_NEW_MIGRATION = '047';
const ROOT = path.resolve(__dirname, '..');

/** Rows to carry through the upgrade: an optioned product, a plain one, stock, and a past order. */
const ROWS = `
  INSERT INTO users (id, email, first_name, last_name, clerk_user_id)
    VALUES ('00000000-0000-4000-8000-000000000001', 'legacy@example.test', 'L', 'U', 'clerk_1');
  INSERT INTO stores (id, owner_id, store_name, store_slug)
    VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', 'Legacy', 'legacy-upgrade');
  INSERT INTO products (id, store_id, sku, name, slug, base_price, track_inventory, variant_count) VALUES
    ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002', 'TEE', 'Tee', 'tee', 20, TRUE, 1),
    ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000002', 'MUG', 'Mug', 'mug', 12, TRUE, 1);
  INSERT INTO product_options (id, store_id, product_id, name, position, "values", value_meta) VALUES
    ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000002',
     '00000000-0000-4000-8000-000000000003', 'Size', 1, '{L,XL}', '{"L":{"note":"kept"}}'),
    ('00000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000002',
     '00000000-0000-4000-8000-000000000003', 'Color', 2, '{Black}', '{}');
  SELECT update_product_stock('00000000-0000-4000-8000-000000000003', 9, 'restock');
  SELECT update_product_stock('00000000-0000-4000-8000-000000000004', 5, 'restock');
  INSERT INTO orders (id, store_id, order_number, customer_email, customer_first_name, customer_last_name,
      shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state,
      shipping_postal_code, subtotal, total_amount)
    VALUES ('00000000-0000-4000-8000-000000000007', '00000000-0000-4000-8000-000000000002', 'L-1',
      'buyer@example.test', 'B', 'U', 'B', 'U', '1 St', 'Austin', 'TX', '78701', 40, 40);
  INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name, unit_price, quantity,
      total_price, variant_title)
    VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000007',
      '00000000-0000-4000-8000-000000000003', 'TEE', 'Tee', 20, 2, 40, 'L / Black');`;

/** What must read the same before and after. Only columns that exist on both sides. */
const KEPT = {
  products: 'SELECT id, sku, name, base_price, stock_quantity, variant_count FROM products ORDER BY id',
  options: 'SELECT id, product_id, name, position, "values", value_meta FROM product_options ORDER BY id',
  variants: 'SELECT id, product_id, sku, title, base_price FROM product_variants ORDER BY id',
  orderLines: 'SELECT id, product_sku, variant_id, variant_title, quantity, total_price FROM order_items ORDER BY id',
  stock: 'SELECT product_id, location_id, on_hand FROM inventory_levels ORDER BY product_id',
  history: 'SELECT id, product_id, delta, balance_after FROM inventory_transactions ORDER BY id',
  users: 'SELECT id, email, clerk_user_id FROM users ORDER BY id',
};

/**
 * Run a statement that must be refused, inside a savepoint so the transaction survives it.
 *
 * @param {import('pg').Client} client - Inside a transaction.
 * @param {string} rule - What is being proved, for the error message.
 * @param {string} sql - The statement.
 * @returns {Promise<void>}
 */
async function refused(client, rule, sql) {
  await client.query('SAVEPOINT attempt');
  const error = await client.query(sql).then(() => null, (e) => e);
  await client.query('ROLLBACK TO SAVEPOINT attempt');
  if (!error || !/^23/.test(error.code)) throw new Error(`${rule}: ${error ? error.message : 'was allowed'}`);
}

/**
 * Read every kept table as one comparable string each.
 *
 * @param {import('pg').Client} client
 * @returns {Promise<Record<string, string>>}
 */
async function snapshot(client) {
  const out = {};
  for (const [name, sql] of Object.entries(KEPT)) out[name] = JSON.stringify((await client.query(sql)).rows);
  return out;
}

/**
 * Build the old shape, upgrade it, and check the result.
 *
 * @returns {Promise<void>}
 */
async function main() {
  const base = new URL(process.env.DATABASE_URL || '');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)) {
    throw new Error('Refusing to run: DATABASE_URL is not on this machine');
  }
  const name = `legacy_upgrade_${process.pid}`;
  const url = new URL(base);
  url.pathname = `/${name}`;
  const env = { ...process.env, DATABASE_URL: url.href, NODE_PATH: path.join(ROOT, 'node_modules') };
  for (const key of ['MIGRATION_DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'POSTGRES_URL_NON_POOLING', 'DIRECT_DATABASE_URL']) {
    delete env[key];
  }
  const migrate = (dir) => execFileSync(process.execPath, [path.join(dir, 'migrate.js')], { env, encoding: 'utf8', stdio: 'pipe' });

  const admin = new Client({ connectionString: base.href });
  await admin.connect();
  const old = fs.mkdtempSync(path.join(os.tmpdir(), 'legacy-upgrade-'));
  let client;
  try {
    await admin.query(`CREATE DATABASE ${name}`);

    // The real runner over only the older files, so its own record of them is what production has.
    fs.copyFileSync(path.join(__dirname, 'migrate.js'), path.join(old, 'migrate.js'));
    fs.mkdirSync(path.join(old, 'migrations'));
    for (const file of fs.readdirSync(path.join(__dirname, 'migrations'))) {
      if (file.endsWith('.sql') && file < FIRST_NEW_MIGRATION) {
        fs.copyFileSync(path.join(__dirname, 'migrations', file), path.join(old, 'migrations', file));
      }
    }
    migrate(old);

    client = new Client({ connectionString: url.href });
    await client.connect();
    await client.query(fs.readFileSync(path.join(__dirname, 'fixtures', 'legacy-variant-schema.sql'), 'utf8'));
    await client.query(ROWS);
    const before = await snapshot(client);

    migrate(__dirname);
    const after = await snapshot(client);
    for (const table of Object.keys(KEPT)) {
      if (before[table] === '[]') throw new Error(`${table}: nothing to compare, so nothing was proved`);
      if (before[table] !== after[table]) throw new Error(`${table} changed:\n${before[table]}\n${after[table]}`);
    }
    if (!/already applied/.test(migrate(__dirname))) throw new Error('A second run was not a no-op');

    await client.query('BEGIN');
    // One statement passes through a moment where both hold the same place.
    await client.query('UPDATE product_options SET position = 3 - position');
    await refused(client, 'two options in one place', 'UPDATE product_options SET position = 1');
    await refused(client, 'names that differ only by case', "UPDATE product_options SET name = 'SIZE' WHERE name = 'Color'");
    await refused(client, 'SKUs that differ only by case', "UPDATE product_variants SET sku = 'tee' WHERE sku = 'MUG'");
    await client.query("UPDATE product_options SET name = repeat('n', 100) WHERE name = 'Size'");
    // A paid order is written through this column. Too narrow, and the order would be lost.
    await client.query(`INSERT INTO order_items (store_id, order_id, product_id, product_sku, product_name,
        unit_price, quantity, total_price, variant_title)
      SELECT store_id, order_id, product_id, product_sku, product_name, unit_price, 1, unit_price, repeat('t', 500)
        FROM order_items LIMIT 1`);
    await client.query('ROLLBACK');
    console.log('OK: a production-shaped database upgrades with its rows unchanged and the new rules in force.');
  } finally {
    if (client) await client.end().catch(() => undefined);
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.end();
    fs.rmSync(old, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`FAILED: ${error.message}`);
  if (error.stderr) console.error(String(error.stderr).trim().split('\n').slice(-3).join('\n'));
  process.exit(1);
});
