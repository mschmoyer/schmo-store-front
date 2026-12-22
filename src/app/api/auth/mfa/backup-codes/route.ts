/**
 * `POST /api/auth/mfa/backup-codes` — replace this account's backup codes.
 */

import { NextResponse } from 'next/server';
import { recordAuthEvent, sourceOf } from '@/lib/auth/events';
import { regenerateBackupCodes } from '@/lib/auth/mfa/backup-codes';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { withSession } from '@/lib/auth/route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Generate new codes; the old ones stop working. */
export const POST = withSession(async (request, session) => {
  const denied = await requireStepUp(session);
  if (denied) return denied;
  const backupCodes = await regenerateBackupCodes(session.userId);
  await recordAuthEvent(session.userId, 'backup_codes_generated', sourceOf(request.headers));
  return NextResponse.json({ success: true, data: { backupCodes } });
});
