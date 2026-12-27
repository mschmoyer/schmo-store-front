/** What one store may ask of the paid model, whichever feature is asking. */

import { AdminApiError } from '@/lib/api/AdminApiError';
import { consumeRateLimit } from '@/lib/auth/rate-limit';

/** Requests a store may make per minute, all AI features together. */
const REQUESTS_PER_MINUTE = 8;

/** Longest description a merchant may send. They describe a shop, not write an essay. */
export const MAX_PROMPT_CHARS = 2_000;

/**
 * Count one AI request against the store. Call it before the model is.
 *
 * @param storeId - The store that pays for it.
 * @returns Nothing when it may go ahead.
 * @throws AdminApiError 429 when the store has asked too often.
 */
export async function spendAiRequest(storeId: string): Promise<void> {
  const { ok, retryAfterSeconds } = await consumeRateLimit(`ai:${storeId}`, REQUESTS_PER_MINUTE, 60);
  if (!ok) {
    throw new AdminApiError(`You have asked for a lot just now. Try again in ${retryAfterSeconds}s.`, 429);
  }
}

/**
 * Check what a merchant typed for the model.
 *
 * @param value - The submitted field.
 * @param missing - Said when it is empty.
 * @returns The trimmed text.
 * @throws AdminApiError 400 when it is empty or too long.
 */
export function readPrompt(value: unknown, missing: string): string {
  const prompt = typeof value === 'string' ? value.trim() : '';
  if (!prompt) throw new AdminApiError(missing, 400);
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new AdminApiError(`Keep the description under ${MAX_PROMPT_CHARS} characters.`, 400);
  }
  return prompt;
}
