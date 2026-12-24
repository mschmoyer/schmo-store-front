/**
 * Limits on the importer's outbound requests.
 *
 * Each call makes this server contact an address somebody typed. Counted per store in the database, so
 * the limit holds across instances and one account cannot turn us on somebody else's site.
 */

import { AdminApiError } from '@/lib/api/adminError';
import { consumeRateLimit } from '@/lib/auth/rate-limit';

const WINDOW_SECONDS = 10 * 60;

/** Calls allowed per store in each ten minutes. */
const LIMITS = { preview: 30, image: 200 } as const;

/**
 * Count one call, or refuse it.
 *
 * @param storeId - The tenant.
 * @param kind - Which budget to spend from.
 * @throws {AdminApiError} 429 when it is spent.
 */
export async function limitPageImport(storeId: string, kind: keyof typeof LIMITS): Promise<void> {
  const decision = await consumeRateLimit(`page-import-${kind}:${storeId}`, LIMITS[kind], WINDOW_SECONDS);
  if (decision.ok) return;
  const minutes = Math.ceil(decision.retryAfterSeconds / 60);
  throw new AdminApiError(
    `That is a lot at once. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
    429
  );
}
