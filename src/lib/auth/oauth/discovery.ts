/** The public documents that tell an app how to sign somebody in. */

import { forward, oauthError } from './route';

/** Seconds. Short, so switching the feature off is not held up by copies of these. */
const CACHE_SECONDS = 15;

/**
 * Serve one of the library's documents, cut down to what is true here.
 *
 * The library advertises endpoints we do not route. An app that believed it would call a 404.
 *
 * @param request - The request, on the document's address.
 * @param fields - What to keep.
 * @returns The document. Any website may read it: it holds nothing private.
 */
export async function discovery(request: Request, fields: readonly string[]): Promise<Response> {
  const answer = await forward(request);
  const document: unknown = answer.ok ? await answer.json() : null;
  if (!document || typeof document !== 'object') {
    return oauthError(503, 'temporarily_unavailable', 'RebelShops could not answer. Try again in a minute.');
  }
  return Response.json(Object.fromEntries(Object.entries(document).filter(([name]) => fields.includes(name))), {
    headers: { 'Cache-Control': `public, max-age=${CACHE_SECONDS}`, 'Access-Control-Allow-Origin': '*' },
  });
}
