import { notifications } from '@mantine/notifications';

/**
 * Show what a ShipStation sync could not match, beside its "finished" message.
 *
 * It stays until dismissed. A size whose stock has stopped updating looks like any other, so a
 * message that disappears by itself would be the only sign of it, gone.
 *
 * @param payload - The sync route's response.
 * @returns Nothing.
 */
export function showSyncWarnings(payload: { warnings?: unknown }): void {
  const warnings = Array.isArray(payload.warnings) ? payload.warnings.map(String) : [];
  if (warnings.length === 0) return;
  const shown = warnings.slice(0, 5);
  const more = warnings.length - shown.length;
  notifications.show({
    title: `${warnings.length} ShipStation SKU${warnings.length === 1 ? ' needs' : 's need'} a look`,
    message: shown.join(' ') + (more > 0 ? ` And ${more} more.` : ''),
    color: 'yellow',
    autoClose: false
  });
}
