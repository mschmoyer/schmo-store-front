/**
 * What each connected app did, for Connected apps.
 *
 * Never the arguments or the answer: both can hold shoppers' details, and "it listed orders at 9:14" is what
 * a merchant needs to notice something is wrong.
 */

import { db } from '@/lib/database/connection';
import { oneLine } from './format';
import type { ToolRecord } from './types';

/** How long calls are kept. */
const RETENTION_DAYS = 90;

/** `refused`: the app was told why, and could do something about it. `error`: it broke. */
export type ToolOutcome = 'ok' | 'refused' | 'error';

/** One call. */
export interface ToolCall {
  readonly connectionId: string;
  /** Null when it was refused before a store was settled. */
  readonly storeId: string | null;
  readonly tool: string;
  readonly outcome: ToolOutcome;
  readonly record?: ToolRecord;
  readonly durationMs: number;
}

/**
 * What to log about a failure.
 *
 * The message stops at its first quote or bracket: from there on Postgres and the parsers repeat the value they
 * were given, which can be a shopper's address, or 200 KB from a caller who wants to keep us busy.
 *
 * @param error - Whatever was thrown.
 * @returns Its kind, code, message and where it came from.
 */
export function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return 'something that is not an error was thrown';
  const code = 'code' in error && typeof error.code === 'string' ? ` ${error.code}` : '';
  const start = error.message.slice(0, 300);
  // An apostrophe inside a word opens nothing.
  const mark = start.search(/["`([{]|(?<!\w)'/);
  const message = oneLine(mark < 0 ? start : `${start.slice(0, mark)}…`, 300);
  // The stack starts with the whole message, which can have lines that look like frames.
  const stack = error.stack ?? '';
  const at = stack.indexOf(error.message);
  const frames = (at < 0 ? '' : stack.slice(at + error.message.length))
    .split('\n', 10)
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 6);
  return [`${error.name}${code}: ${message}`, ...frames].join('\n');
}

/**
 * Write one call down.
 *
 * Never throws: by now the work is done, and an app told that it failed would do it again.
 *
 * @param call - What happened.
 */
export async function logToolCall(call: ToolCall): Promise<void> {
  try {
    await db.query(
      `INSERT INTO mcp_tool_calls (connection_id, store_id, tool, outcome, record_type, record_id, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        call.connectionId,
        call.storeId,
        call.tool,
        call.outcome,
        call.record?.type ?? null,
        call.record?.id ?? null,
        Math.round(call.durationMs),
      ]
    );
  } catch (error) {
    console.error(`[mcp] could not log a call to ${call.tool}:`, describeFailure(error));
  }
}

/**
 * Delete calls past their time. For the daily job.
 *
 * @returns How many went.
 */
export async function purgeToolCalls(): Promise<number> {
  const { rowCount } = await db.query(
    `DELETE FROM mcp_tool_calls WHERE created_at < now() - make_interval(days => $1)`,
    [RETENTION_DAYS]
  );
  return rowCount ?? 0;
}
