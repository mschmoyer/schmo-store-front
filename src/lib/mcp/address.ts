/** The server's address as a person types it. Light, unlike the auth config that also knows it. */

import { getAuthOrigin } from '@/lib/auth/env';

/**
 * Where to point an assistant.
 *
 * @returns `https://rebelshops.com/mcp` in production, and this copy's own address anywhere else. The
 *   same value as `mcpResource()`, which every token is bound to; a test holds them together.
 */
export function mcpAddress(): string {
  return `${getAuthOrigin()}/mcp`;
}
