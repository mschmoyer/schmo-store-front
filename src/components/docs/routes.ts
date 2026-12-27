/** What the `/docs/*.md` files share. */

import { mcpAddress } from '@/lib/mcp/address';
import { requireDocs } from './access';
import { docsMarkdown } from './markdown';
import type { DocsSlug } from './pages';

/**
 * Serve text that must never outlive the switch.
 *
 * @param text - Markdown.
 * @returns The response, marked not to be stored.
 */
export function markdownResponse(text: string): Response {
  return new Response(text, {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'private, no-store' },
  });
}

/**
 * A handler for one page's Markdown.
 *
 * @param slug - Which page.
 * @returns The `GET` handler. 404 for anyone who may not read the docs.
 */
export function docsMarkdownRoute(slug: DocsSlug): () => Promise<Response> {
  return async () => {
    await requireDocs();
    return markdownResponse(docsMarkdown(slug, mcpAddress()));
  };
}
