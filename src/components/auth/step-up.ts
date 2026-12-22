/**
 * `fetch`, for actions the server may want a second factor for.
 *
 * Callers write an ordinary request. If the server answers "prove it's you", {@link StepUpHost} asks,
 * and the request is sent again; the caller only ever sees the final response.
 */

import type { MfaDenialCode } from '@/lib/auth/mfa/policy';

/** Asks the user to satisfy a denial. Resolves `true` when it is worth trying again. */
export type StepUpHandler = (code: MfaDenialCode) => Promise<boolean>;

let handler: StepUpHandler | null = null;

/**
 * Register the dialog. Called by {@link StepUpHost}.
 *
 * @param next - The handler, or `null` on unmount.
 */
export function setStepUpHandler(next: StepUpHandler | null): void {
  handler = next;
}

/**
 * Whether a response is the server asking for a second factor.
 *
 * @param response - Any response. Its body is left unread.
 * @returns The denial code, or `null`.
 */
async function denialIn(response: Response): Promise<MfaDenialCode | null> {
  if (response.status !== 403) return null;
  const body = (await response.clone().json().catch(() => null)) as { code?: string } | null;
  const code = body?.code;
  return code === 'MFA_REQUIRED' || code === 'MFA_ENROLL_REQUIRED' || code === 'REAUTH_REQUIRED' ? code : null;
}

/**
 * Send a request, pausing for a second factor when the server requires one.
 *
 * @param input - As for `fetch`.
 * @param init - As for `fetch`. The body must be re-sendable, so not a stream.
 * @returns The final response: still a 403 when the user backed out.
 */
export async function fetchWithStepUp(input: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  const code = await denialIn(response);
  if (!code || !handler) return response;
  return (await handler(code)) ? fetch(input, init) : response;
}
