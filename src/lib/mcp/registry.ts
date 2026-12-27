/**
 * Every tool there is.
 *
 * The server, the docs, the tenant-isolation test and the check on the skills all read this list, so a tool
 * added here is served, documented and tested without anyone remembering to.
 */

import { orderTools } from './tools/orders';
import { manualOrderTools } from './tools/manual-orders';
import { productTools } from './tools/products';
import { reportTools } from './tools/reports';
import { syncTools } from './tools/sync';
import type { ToolDefinition } from './types';

/** In the order the docs list them. */
export const TOOLS: readonly ToolDefinition[] = [
  ...reportTools,
  ...orderTools,
  ...manualOrderTools,
  ...productTools,
  ...syncTools,
];
