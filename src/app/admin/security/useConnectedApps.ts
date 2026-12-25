'use client';

import * as React from 'react';
import type { ConnectedApp, ConnectedApps } from '@/lib/mcp/connected-app';

/** What the security page knows about connected apps. */
export interface ConnectedAppsState {
  /** Whether to mention them at all. False until we have asked, and for anyone who may not connect one. */
  available: boolean;
  apps: ConnectedApp[];
  /** Set when we could not ask. */
  failed: boolean;
  reload: () => Promise<void>;
}

/**
 * Read which apps are connected.
 *
 * @returns {@link ConnectedAppsState}
 */
export function useConnectedApps(): ConnectedAppsState {
  const [data, setData] = React.useState<ConnectedApps>({ available: false, apps: [] });
  const [failed, setFailed] = React.useState(false);

  const reload = React.useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/admin/connected-apps', { cache: 'no-store' });
      const body = (await response.json()) as { data?: ConnectedApps };
      if (!body.data) throw new Error('No data');
      setData(body.data);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  React.useEffect(() => {
    void (async () => reload())();
  }, [reload]);

  return { ...data, failed, reload };
}
