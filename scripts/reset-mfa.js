#!/usr/bin/env node
/**
 * Remove every second factor from one account, sign it out everywhere, and disconnect its apps: whoever got
 * in may have connected one of their own.
 *
 *   DATABASE_URL=... node scripts/reset-mfa.js merchant@example.com            # show only
 *   DATABASE_URL=... node scripts/reset-mfa.js merchant@example.com --confirm  # do it
 *
 * The last resort for someone who has lost their device *and* their backup codes. It is also what
 * an attacker who has their Google account would ask support for: follow docs/authentication.md,
 * "Recovering an account", before running it.
 */

const { Client } = require('pg');

async function main() {
  const [email, flag] = process.argv.slice(2);
  if (!email || !process.env.DATABASE_URL) {
    console.error('Usage: DATABASE_URL=... node scripts/reset-mfa.js <email> [--confirm]');
    process.exit(1);
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const found = await client.query(
      `SELECT u.id, u.is_admin,
              (SELECT count(*)::int FROM auth_passkeys p WHERE p.user_id = u.id) AS passkeys,
              (SELECT count(*)::int FROM auth_totp t WHERE t.user_id = u.id) AS totp,
              (SELECT count(*)::int FROM auth_sessions s WHERE s.user_id = u.id) AS sessions,
              (SELECT count(*)::int FROM mcp_connections c
                WHERE c.user_id = u.id AND c.revoked_at IS NULL AND c.expires_at > now()) AS apps
         FROM users u WHERE u.email = lower($1)`,
      [email]
    );
    const user = found.rows[0];
    if (!user) {
      console.error('No account with that email.');
      process.exitCode = 1;
      return;
    }
    console.log(
      `${user.is_admin ? 'PLATFORM OPERATOR. ' : ''}${user.passkeys} passkey(s), ${user.totp} authenticator, ${user.sessions} session(s), ${user.apps} connected app(s).`
    );
    if (flag !== '--confirm') {
      console.log('Nothing changed. Add --confirm to remove them, sign the account out and disconnect its apps.');
      return;
    }

    await client.query('BEGIN');
    for (const table of ['auth_passkeys', 'auth_totp', 'auth_backup_codes', 'auth_sessions']) {
      await client.query(`DELETE FROM ${table} WHERE user_id = $1`, [user.id]);
    }
    await client.query('UPDATE mcp_connections SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [user.id]);
    for (const table of ['oauthRefreshToken', 'oauthAccessToken', 'oauthConsent']) {
      await client.query(`DELETE FROM "${table}" WHERE "userId" = $1`, [user.id]);
    }
    await client.query(`INSERT INTO auth_events (user_id, event) VALUES ($1, 'mfa_reset_by_operator')`, [user.id]);
    await client.query('COMMIT');
    console.log('Done. They must sign in with Google, set up a new factor, and connect their apps again.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
