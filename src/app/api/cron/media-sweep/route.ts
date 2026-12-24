/**
 * Vercel Cron target: delete uploaded images nothing uses any more. Schedule declared in
 * `vercel.json` under `crons`, minutes after the other daily jobs so the database wakes once.
 *
 * Vercel Cron issues a GET with `Authorization: Bearer ${CRON_SECRET}`. POST is also accepted so an
 * operator can trigger a sweep on demand.
 */

import { NextResponse } from 'next/server';
import { sweepUnusedMedia } from '@/lib/media/cleanup';
import { cronContext, verifyCronRequest } from '../_lib/cron-auth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * Execute the sweep behind the cron bearer check.
 *
 * @param request - Inbound cron or operator request.
 * @returns 200 with the run's real counts, 401 unauthenticated, 500 on failure.
 */
async function handle(request: Request): Promise<NextResponse> {
  const auth = verifyCronRequest(request);
  if (!auth.authorized) {
    return auth.response;
  }

  const context = cronContext();
  try {
    const summary = await sweepUnusedMedia();
    console.log(
      `[cron:media-sweep] marked ${summary.marked}, restored ${summary.restored}, ` +
        `deleted ${summary.deleted} image(s), freed ${summary.freedBytes} bytes`
    );
    return NextResponse.json({ success: true, job: 'media-sweep', ...context, summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error('[cron:media-sweep] job failed:', message);
    return NextResponse.json(
      { success: false, job: 'media-sweep', ...context, error: message },
      { status: 500 }
    );
  }
}

/**
 * Vercel Cron entry point.
 *
 * @param request - Inbound request.
 * @returns The job result.
 */
export async function GET(request: Request): Promise<NextResponse> {
  return handle(request);
}

/**
 * Manual trigger entry point.
 *
 * @param request - Inbound request.
 * @returns The job result.
 */
export async function POST(request: Request): Promise<NextResponse> {
  return handle(request);
}
