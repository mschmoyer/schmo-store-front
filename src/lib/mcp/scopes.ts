/**
 * What an app can be allowed to do. Safe to import from the browser: the consent page, Connected apps and
 * the docs all describe permissions from here, so none of them can promise something different.
 */

/** Every permission, in the order people read them. `optIn` ones start switched off on the consent page. */
export const MCP_SCOPES = {
  'orders:read': { label: 'See orders, and mark them as reviewed', optIn: false, writes: false },
  'products:read': { label: 'See products and stock', optIn: false, writes: false },
  'reports:read': { label: 'See sales and visitor reports', optIn: false, writes: false },
  'customers:read': { label: 'See shoppers’ names, addresses and emails', optIn: true, writes: false },
  'products:write': { label: 'Add draft products', optIn: true, writes: true },
  'orders:write': { label: 'Add orders', optIn: true, writes: true },
  'sync:run': { label: 'Start a ShipStation sync', optIn: true, writes: true },
} as const;

/** One permission. */
export type McpScope = keyof typeof MCP_SCOPES;

/** Every permission name. */
export const ALL_SCOPES = Object.keys(MCP_SCOPES) as McpScope[];

/** What a first connection asks for. */
export const FIRST_SCOPES = ALL_SCOPES.filter((scope) => !MCP_SCOPES[scope].optIn);

/**
 * Whether a value names a permission.
 *
 * @param value - Anything, usually from a token or a request.
 * @returns `true` for a known permission.
 */
export function isMcpScope(value: unknown): value is McpScope {
  return typeof value === 'string' && Object.hasOwn(MCP_SCOPES, value);
}
