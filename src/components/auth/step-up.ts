/**
 * `fetch`, for actions the server may want a second factor for.
 *
 * Callers write an ordinary request. If the server answers "prove it's you", {@link StepUpHost} asks,
 * and the request is sent again; the caller only ever sees the final response. Nothing the user typed
 * is written down while they are asked: it stays in the page, and in the request this holds.
 */

import type { MfaDenialCode } from '@/lib/auth/mfa/policy';

/** What the dialog can say about the request it is holding up. */
export interface StepUpOptions {
  /** What the server does not have yet, opening a sentence: `Your new ShipStation key`. */
  unsaved?: string;
}

/** Asks the user to satisfy a denial. Resolves `true` when it is worth trying again. */
export type StepUpHandler = (code: MfaDenialCode, options: StepUpOptions) => Promise<boolean>;

/** `fetch` or {@link fetchWithStepUp}, for code that runs both inside the dialog and outside it. */
export type SendRequest = (input: string, init?: RequestInit) => Promise<Response>;

let handler: StepUpHandler | null = null;
const listeners = new Set<() => void>();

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
export async function denialIn(response: Response): Promise<MfaDenialCode | null> {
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
 * @param options - {@link StepUpOptions}
 * @returns The final response: still a 403 when the user backed out.
 */
export async function fetchWithStepUp(
  input: string,
  init?: RequestInit,
  options: StepUpOptions = {}
): Promise<Response> {
  const response = await fetch(input, init);
  const code = await denialIn(response);
  if (!code || !handler) return response;
  return (await handler(code, options)) ? fetch(input, init) : response;
}

/** Open the setup dialog before any request needs it, so nothing is waiting on the outcome. */
export function setUpSecondStep(): void {
  void handler?.('MFA_ENROLL_REQUIRED', {});
}

/**
 * Hear about a first factor being added through the dialog.
 *
 * @param listener - Called each time.
 * @returns Stops listening.
 */
export function onSecondStepAdded(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tell {@link onSecondStepAdded} listeners. Called by {@link StepUpHost}. */
export function announceSecondStepAdded(): void {
  listeners.forEach((listener) => listener());
}
