import { List, ListItem, ScrollAreaAutosize } from '@mantine/core';
import { notifications } from '@mantine/notifications';

/**
 * Read what a sync could not match.
 *
 * @param payload - The sync route's response.
 * @returns One sentence per SKU.
 */
export function readSyncWarnings(payload: { warnings?: unknown }): string[] {
  return Array.isArray(payload.warnings) ? payload.warnings.map(String) : [];
}

/**
 * Head a list of them.
 *
 * @param count - How many there are.
 * @returns The heading.
 */
export function syncWarningsTitle(count: number): string {
  return `${count} ShipStation SKU${count === 1 ? ' needs' : 's need'} a look`;
}

/**
 * Show what a ShipStation sync could not match, beside its "finished" message.
 *
 * It stays until dismissed. A size whose stock has stopped updating looks like any other, so a
 * message that disappears by itself would be the only sign of it, gone. Every warning is listed, because
 * this is the only place a merchant can read them.
 *
 * @param payload - The sync route's response.
 * @returns Nothing.
 */
export function showSyncWarnings(payload: { warnings?: unknown }): void {
  const warnings = readSyncWarnings(payload);
  if (warnings.length === 0) return;
  notifications.show({
    title: syncWarningsTitle(warnings.length),
    message: (
      <ScrollAreaAutosize mah={280} type="auto" offsetScrollbars>
        <List size="sm" spacing="xs">
          {warnings.map((warning) => (
            <ListItem key={warning}>{warning}</ListItem>
          ))}
        </List>
      </ScrollAreaAutosize>
    ),
    color: 'yellow',
    autoClose: false
  });
}
