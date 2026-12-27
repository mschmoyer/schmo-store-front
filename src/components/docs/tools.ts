/** The tools as the docs show them. Server only: the registry reaches the database. */

import { TOOLS } from '@/lib/mcp/registry';
import { MCP_SCOPES } from '@/lib/mcp/scopes';

/** One row. */
export interface DocsTool {
  name: string;
  title: string;
  /** What it does for the merchant. The rest of a description is advice for the assistant. */
  summary: string;
  example: string;
  /** In the words of the approval page. */
  permission: string;
  writes: boolean;
}

/**
 * Describe every tool there is.
 *
 * @returns One row per registry entry, in its order.
 */
export function docsTools(): readonly DocsTool[] {
  return TOOLS.map(({ name, title, description, example, scope, writes }) => ({
    name,
    title,
    summary: /^[\s\S]+?[.!?](?=\s|$)/.exec(description)?.[0] ?? description,
    example,
    permission: MCP_SCOPES[scope].label,
    writes,
  }));
}
