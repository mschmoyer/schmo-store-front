import { notFound } from 'next/navigation';
import { docsArePublic } from '@/components/docs/access';
import { llmsText } from '@/components/docs/markdown';
import { markdownResponse } from '@/components/docs/routes';
import { getAuthOrigin } from '@/lib/auth/env';
import { mcpAddress } from '@/lib/mcp/address';

export const dynamic = 'force-dynamic';

/**
 * `/llms.txt` — where an assistant finds the docs. It lists nothing else, so it is missing while they are.
 *
 * @returns The list, or 404 until every merchant may connect.
 */
export async function GET(): Promise<Response> {
  if (!(await docsArePublic())) notFound();
  return markdownResponse(llmsText(getAuthOrigin(), mcpAddress()));
}
