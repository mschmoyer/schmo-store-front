/**
 * The contract between the server and its tools.
 *
 * `McpPrincipal` is deliberately not a `UserSession`, and cannot be passed as one: a session can do anything
 * its owner can, and a connected app can only do what was ticked.
 */

import type * as z from 'zod';
import type { McpScope } from './scopes';

/** A store a connection may touch. */
export interface McpStore {
  readonly id: string;
  /** Its address name, which is how a tool call picks one. */
  readonly slug: string;
  readonly name: string;
  readonly currency: string;
}

/** Who is calling, settled from the token and then from the database. */
export interface McpPrincipal {
  readonly kind: 'mcp';
  readonly connectionId: string;
  readonly userId: string;
  readonly clientId: string;
  readonly clientName: string;
  readonly scopes: ReadonlySet<McpScope>;
  /** Never empty. A connection with no stores left does not resolve. */
  readonly stores: readonly McpStore[];
}

/** What a tool is given. `store` is already checked against the connection. */
export interface ToolContext {
  readonly principal: McpPrincipal;
  readonly store: McpStore;
  /** `https://rebelshops.com`, for links into the admin. */
  readonly origin: string;
}

/** What a change touched, for the activity list. */
export interface ToolRecord {
  readonly type: 'order' | 'product';
  readonly id: string;
}

/** What a tool returns. The server adds `store` to `data` and writes the text version. */
export interface ToolResult<T> {
  readonly data: T;
  /** Only for a change. */
  readonly record?: ToolRecord;
}

/** One tool. Build it with {@link defineTool}. */
export interface ToolDefinition<I extends z.ZodObject = z.ZodObject, O extends z.ZodObject = z.ZodObject> {
  /** `snake_case`, and permanent: skills and saved chats refer to it. */
  readonly name: string;
  readonly title: string;
  /** Facts for the assistant: what it returns, when to use it, what it does not do. Never a sales pitch. */
  readonly description: string;
  /** What a merchant might say to get it. Shown in the docs. */
  readonly example: string;
  readonly scope: McpScope;
  /** Without `store`: the server adds that to every tool. */
  readonly input: I;
  /** Without `store`: the server adds that too. Money uses `moneySchema`. */
  readonly output: O;
  /** Changes something. Always true on a scope that writes, and possible on one that only reads. */
  readonly writes: boolean;
  /** Calling it twice with the same input is the same as once. */
  readonly idempotent: boolean;
  /**
   * How often one connection may call it in an hour, counted by itself. Without it, a tool on a scope that
   * writes shares one small allowance with the others. For one that is called more often than it changes things.
   */
  readonly hourlyLimit?: number;
  run(context: ToolContext, input: z.output<I>): Promise<ToolResult<z.input<O>>>;
}

/**
 * Declare a tool, keeping its input and output types.
 *
 * @param tool - The tool.
 * @returns The same tool.
 */
export function defineTool<I extends z.ZodObject, O extends z.ZodObject>(tool: ToolDefinition<I, O>): ToolDefinition<I, O> {
  return tool;
}

/**
 * A failure the assistant should read out, such as "ShipStation is not connected. Connect it at …".
 *
 * Anything else a tool throws is logged and reported as a plain "something went wrong", because an
 * unplanned message can carry a query or somebody's address.
 */
export class ToolError extends Error {
  override readonly name = 'ToolError';
}
