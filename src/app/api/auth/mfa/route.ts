/**
 * `GET /api/auth/mfa` — which second factors this account has.
 */

import { NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { listPasskeys } from '@/lib/auth/mfa/passkeys';
import { checkCanEnroll } from '@/lib/auth/mfa/policy';
import { withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Describe the caller's factors, and what (if anything) stands between them and adding one. */
export const GET = withSession(async (_request, session) => {
  const [passkeys, rest, enrollBlockedBy] = await Promise.all([
    listPasskeys(session.userId),
    db.query<{ totp: boolean; codes: number }>(
      `SELECT EXISTS (SELECT 1 FROM auth_totp WHERE user_id = $1 AND confirmed_at IS NOT NULL) AS totp,
              (SELECT count(*) FROM auth_backup_codes WHERE user_id = $1 AND used_at IS NULL)::int AS codes`,
      [session.userId]
    ),
    checkCanEnroll(session),
  ]);
  return NextResponse.json({
    success: true,
    data: { passkeys, totp: rest.rows[0].totp, backupCodesRemaining: rest.rows[0].codes, enrollBlockedBy },
  });
});
