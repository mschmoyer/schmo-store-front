#!/usr/bin/env node
/**
 * Look for what the old authentication could have left behind. Reads only.
 *
 *   DATABASE_URL=... node scripts/audit-production-accounts.js
 *
 *  - demo accounts, whose password was published in this repository;
 *  - operator accounts, each of which should be someone you recognise;
 *  - orders written by the removed `POST /api/orders`, which marked them paid without a payment.
 */

const { Client } = require('pg');

const QUERIES = [
  [
    'Demo accounts (expect none in production)',
    `SELECT u.email, u.is_admin, u.last_login, s.store_slug FROM users u LEFT JOIN stores s ON s.owner_id = u.id
      WHERE u.id::text LIKE '550e8400-e29b-41d4-a716-44665544%'
         OR u.email IN ('demo@schmostore.com', 'store.owner@example.com', 'another.user@example.com')`,
  ],
  ['Platform operators', 'SELECT email, is_active, created_at, last_login FROM users WHERE is_admin ORDER BY created_at'],
  [
    'Orders completed without a payment (expect none on real stores)',
    `SELECT s.store_slug, count(*)::int AS orders, sum(o.total_amount) AS claimed_total,
            min(o.created_at) AS first, max(o.created_at) AS last
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.payment_method = 'local_completion' GROUP BY 1 ORDER BY 2 DESC`,
  ],
];

async function main() {
  if (!process.env.DATABASE_URL) {
    console.error('Usage: DATABASE_URL=... node scripts/audit-production-accounts.js');
    process.exit(1);
  }
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query('BEGIN READ ONLY');
    for (const [title, sql] of QUERIES) {
      const { rows } = await client.query(sql);
      console.log(`\n${title}: ${rows.length}`);
      if (rows.length > 0) console.table(rows);
    }
    await client.query('ROLLBACK');
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
