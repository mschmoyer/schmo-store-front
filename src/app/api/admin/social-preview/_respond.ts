import { NextResponse } from 'next/server';

import { adminErrorResponse } from '@/lib/api/adminError';
import { SocialPreviewFieldError } from '@/lib/social-preview/validate';

/**
 * {@link adminErrorResponse}, plus which settings were at fault so the form can point at them.
 *
 * @param error - Whatever was caught.
 * @param context - The route, for the log line.
 * @returns The error response.
 */
export function socialPreviewErrorResponse(error: unknown, context: string): NextResponse {
  if (error instanceof SocialPreviewFieldError) {
    return NextResponse.json(
      { success: false, error: error.message, fields: error.fields },
      { status: error.status }
    );
  }
  return adminErrorResponse(error, context);
}
