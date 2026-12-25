/**
 * Who can use the MCP server right now.
 *
 * Two switches rather than one, so it can be proved against the real Claude and ChatGPT on the live site
 * before any merchant sees it. Read on every request: switching off is how a problem is stopped.
 */

import { isFlagOn } from '@/lib/platform/flags';

/** `off`: nothing answers. `operators`: only `users.is_admin`. `everyone`: any merchant. */
export type McpAccess = 'off' | 'operators' | 'everyone';

/**
 * Read the switches.
 *
 * @returns Who may connect.
 */
export async function mcpAccess(): Promise<McpAccess> {
  const [everyone, operators] = await Promise.all([isFlagOn('mcp_everyone'), isFlagOn('mcp_operators')]);
  if (everyone) return 'everyone';
  return operators ? 'operators' : 'off';
}

/**
 * Whether one person may use it.
 *
 * Being an operator opens the door early. It grants nothing past the door: a connection only ever reaches
 * the stores its owner ticked.
 *
 * @param isAdmin - `users.is_admin`, read in this request.
 * @returns `true` when they may.
 */
export async function canUseMcp(isAdmin: boolean): Promise<boolean> {
  const access = await mcpAccess();
  return access === 'everyone' || (access === 'operators' && isAdmin);
}
