/**
 * An error a route raises on purpose, carrying a message written for a merchant to read.
 *
 * Kept apart from `./adminError` — which builds the HTTP response and therefore imports
 * `next/server` — so that pure validation logic can throw one without pulling the framework in.
 * Anything that runs in a unit test or in the browser wants this module, not that one.
 */

/** An error a route raises deliberately, whose message is safe to show the caller. */
export class AdminApiError extends Error {
  readonly status: number;

  /**
   * @param message - Text written for a merchant to read. Never interpolate database output here.
   * @param status - The HTTP status to answer with.
   */
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
  }
}

/**
 * What may be repeated to a merchant from an error this code did not write for them.
 *
 * Anything carrying a `code` came from the database driver or the network, and quotes values, table names
 * or addresses. `P0001` is the exception: this project's own `RAISE EXCEPTION`, worded for a person.
 *
 * @param error - Whatever was caught.
 * @param fallback - Said instead when the message is not fit to show.
 * @returns A sentence. Log the original separately.
 */
export function publicMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || error instanceof TypeError || error instanceof ReferenceError) return fallback;
  const code = (error as { code?: unknown }).code;
  return code === undefined || code === 'P0001' ? error.message : fallback;
}
