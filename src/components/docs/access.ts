/** Who may see the docs. Server only. */

import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getSessionFromHeaders } from '@/lib/auth/session';
import { canUseMcp, mcpAccess } from '@/lib/mcp/access';

/**
 * Answer 404 unless this person may connect an assistant, so nothing hints at it before launch.
 *
 * Reads the request, which also keeps every page that calls it out of any cache.
 */
export async function requireDocs(): Promise<void> {
  const session = await getSessionFromHeaders(await headers());
  if (!(await canUseMcp(session?.isAdmin ?? false))) notFound();
}

/**
 * Whether pages everyone shares may link to the docs: the footer, the sitemap and `/llms.txt`.
 *
 * Operators trying it early do not count, because one copy of those pages is served to every visitor.
 *
 * @returns `true` only when every merchant may connect. A database that cannot answer is a no, so those
 *   pages still build without one.
 */
export async function docsArePublic(): Promise<boolean> {
  try {
    return (await mcpAccess()) === 'everyone';
  } catch (error) {
    console.error('[docs] could not read whether assistants are switched on:', error);
    return false;
  }
}
