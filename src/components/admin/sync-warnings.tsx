import { List, ListItem, ScrollAreaAutosize } from '@mantine/core';
import { notifications } from '@mantine/notifications';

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
  const warnings = Array.isArray(payload.warnings) ? payload.warnings.map(String) : [];
  if (warnings.length === 0) return;
  notifications.show({
    title: `${warnings.length} ShipStation SKU${warnings.length === 1 ? ' needs' : 's need'} a look`,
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
