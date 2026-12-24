/**
 * The review screen's three requests.
 */

import type { PageDraft } from '@/lib/catalog/page-import/draft-schema';
import type { PagePreview } from '@/lib/catalog/page-import/types';

/** Images copied at once. Enough to be quick, few enough to be polite to the site they come from. */
const COPIES_AT_ONCE = 3;

/** A request the server turned down, with its reason and, sometimes, a code. */
export class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string
  ) {
    super(message);
  }
}

/**
 * Send one request.
 *
 * @param path - After `/api/admin/products/from-page`.
 * @param body - What to send.
 * @returns The response's `data`.
 * @throws {RequestError} When the server says no.
 */
async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`/api/admin/products/from-page${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.success) {
    throw new RequestError(
      payload?.error ?? 'Something went wrong on our side. Try again.',
      response.status,
      payload?.code
    );
  }
  return payload.data as T;
}

/**
 * Read a product page. Saves nothing.
 *
 * @param url - The page.
 * @returns What it says.
 */
export function readPage(url: string): Promise<PagePreview> {
  return post('/preview', { url });
}

/**
 * Save a reviewed page as a draft product.
 *
 * @param draft - The review.
 * @returns The new product.
 */
export async function saveDraft(draft: PageDraft): Promise<{ id: string; name: string }> {
  return (await post<{ product: { id: string; name: string } }>('', draft)).product;
}

/** How copying a set of images ended. */
export interface CopyOutcome {
  /** Addresses that could not be copied. */
  failed: string[];
  /** Whether a site said no, in which case the rest were not asked for. */
  refused: boolean;
}

/**
 * Copy images into the store's library.
 *
 * When a site refuses one, nothing more is requested. Asking again for the next image would be
 * hammering on a closed door.
 *
 * @param urls - Addresses on the page.
 * @param copied - Copies already made, by address. Added to, so that saving again repeats nothing.
 * @param onProgress - Told how many are done.
 * @returns What could not be copied.
 * @throws {RequestError} When the problem is ours or the merchant's session, not the image.
 */
export async function copyImages(
  urls: readonly string[],
  copied: Map<string, string>,
  onProgress: (done: number) => void
): Promise<CopyOutcome> {
  const waiting = urls.filter((url) => !copied.has(url));
  const failed: string[] = [];
  let done = urls.length - waiting.length;
  let refused = false;
  let fatal: unknown = null;

  const worker = async (): Promise<void> => {
    while (!refused && !fatal) {
      const url = waiting.shift();
      if (!url) return;
      try {
        copied.set(url, (await post<{ id: string }>('/image', { url })).id);
        onProgress((done += 1));
      } catch (error) {
        // These say something about the image. Anything else (signed out, rate limited, storage full)
        // would fail the same way for every one of them.
        const aboutTheImage = error instanceof RequestError && [400, 413, 415, 422].includes(error.status);
        if (!aboutTheImage) fatal = error;
        else failed.push(url);
        if (error instanceof RequestError && error.code === 'SITE_REFUSED') refused = true;
      }
    }
  };
  onProgress(done);
  await Promise.all(Array.from({ length: COPIES_AT_ONCE }, worker));
  if (fatal) throw fatal;
  return { failed: [...failed, ...waiting], refused };
}
