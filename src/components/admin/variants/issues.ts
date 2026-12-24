/**
 * Pointing a refused save at the row and field that caused it.
 *
 * The server answers with paths into the body that was sent, so they are translated against that
 * body's row order at once; the grid can then be filtered and re-sorted without losing them.
 */

import type { DraftOption, DraftRow } from './editorState';

/** One problem as the save route reports it. */
export interface SaveIssue {
  path: (string | number)[];
  message: string;
}

/** A problem on one row. */
export interface RowIssue {
  field: string;
  message: string;
}

/** Problems sorted by where they are shown. */
export interface SortedIssues {
  rows: Map<string, RowIssue[]>;
  general: string[];
}

/**
 * Sort issues into rows and everything else.
 *
 * @param issues - From the server or the schema.
 * @param rows - The rows in the order they were sent.
 * @param options - The options, to name what is wrong with one.
 * @returns Problems by row key, and the rest as sentences.
 */
export function sortIssues(
  issues: readonly SaveIssue[],
  rows: readonly DraftRow[],
  options: readonly DraftOption[]
): SortedIssues {
  const sorted: SortedIssues = { rows: new Map(), general: [] };
  for (const { path, message } of issues) {
    const [area, at, field] = path;
    if (area === 'variants' && typeof at === 'number' && rows[at]) {
      const list = sorted.rows.get(rows[at].key) ?? [];
      list.push({ field: String(field ?? ''), message });
      sorted.rows.set(rows[at].key, list);
    } else if (area === 'options' && typeof at === 'number' && options[at]) {
      sorted.general.push(`${options[at].name || `Option ${at + 1}`}: ${message}`);
    } else {
      sorted.general.push(message);
    }
  }
  return sorted;
}

/**
 * Mark the rows whose SKU another product already uses.
 *
 * @param message - The `SKU_TAKEN` message, which lists them as `SKU (product name)`.
 * @param rows - The rows.
 * @returns Problems by row key.
 */
export function takenSkuIssues(message: string, rows: readonly DraftRow[]): Map<string, RowIssue[]> {
  const listed = ` ${message.toLowerCase()}`;
  return new Map(
    rows
      .filter((row) => {
        const sku = row.sku.trim().toLowerCase();
        return [' ', ', '].some((before) => listed.includes(`${before}${sku} (`));
      })
      .map((row) => [row.key, [{ field: 'sku', message: 'Another product uses this SKU' }]])
  );
}
