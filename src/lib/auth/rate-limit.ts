/**
 * Rate limiting that holds across serverless instances.
 *
 * `src/lib/ai/rate-limit.ts` counts in process memory, so on Vercel its real limit is multiplied by
 * the number of warm instances. That is fine for cost control and useless against guessing a
 * six-digit code. This one counts in Postgres.
 */

import { db } from '@/lib/database/connection';

/** The outcome of counting one attempt. */
export interface RateLimitDecision {
  ok: boolean;
  /** Attempts in this window, this one included. */
  count: number;
  retryAfterSeconds: number;
}

/**
 * Count one attempt against a fixed window.
 *
 * A single upsert, so concurrent attempts cannot each read "one left".
 *
 * @param key - What is being limited, e.g. `mfa:<userId>`.
 * @param limit - Attempts allowed per window.
 * @param windowSeconds - Window length.
 * @returns Whether this attempt is allowed. Database errors propagate: the callers are security
 *   checks, and a limiter that fails open is not one.
 */
export async function consumeRateLimit(
  key: string,
  limit: number,
  windowSeconds: number
): Promise<RateLimitDecision> {
  const result = await db.query<{ count: number; retry_after: number }>(
    `INSERT INTO rate_limits AS r (key, count, reset_at)
     VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE
        SET count    = CASE WHEN r.reset_at <= now() THEN 1 ELSE r.count + 1 END,
            reset_at = CASE WHEN r.reset_at <= now() THEN EXCLUDED.reset_at ELSE r.reset_at END
     RETURNING count, ceil(extract(epoch FROM reset_at - now()))::int AS retry_after`,
    [key, windowSeconds]
  );
  const row = result.rows[0];
  return { ok: row.count <= limit, count: row.count, retryAfterSeconds: Math.max(1, row.retry_after) };
}

/**
 * Forget a key's attempts, after a success proves the caller was not guessing.
 *
 * @param key - The limited key.
 */
export async function clearRateLimit(key: string): Promise<void> {
  await db.query('DELETE FROM rate_limits WHERE key = $1', [key]);
}
