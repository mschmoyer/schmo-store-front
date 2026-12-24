'use client';

import React from 'react';
import { Alert, Switch } from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { PanelSkeleton } from '@/components/admin/AdminSkeletons';
import { PlatformErrorState, PlatformPanel, usePlatformData } from '@/components/platform';
import type { PlatformFlag } from '@/lib/platform/flags';
import styles from './features.module.css';

/**
 * `/platform/features` — features an operator can turn on and off for every store.
 *
 * A switch moves only once the server says it has, because turning one on can be refused.
 *
 * @returns The screen.
 */
export default function FeaturesPage(): React.ReactElement {
  const { data, error, isLoading, reload } = usePlatformData<{ flags: PlatformFlag[] }>('/api/platform/flags');
  const [changed, setChanged] = React.useState<PlatformFlag[] | null>(null);
  const [saving, setSaving] = React.useState<string | null>(null);
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const flags = changed ?? data?.flags;

  const change = async (key: string, enabled: boolean) => {
    setSaving(key);
    setRefusal(null);
    try {
      const response = await fetch('/api/platform/flags', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, enabled }),
      });
      const body = (await response.json().catch(() => null)) as {
        data?: { flags: PlatformFlag[] };
        error?: string;
      } | null;
      if (response.ok && body?.data) setChanged(body.data.flags);
      else setRefusal(body?.error ?? 'That may not have been saved. Reload the page to see where it stands.');
    } catch {
      setRefusal('We couldn’t reach the server. Reload the page to see where it stands.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className={styles.page}>
      <AdminPageHeader title="Features" description="Turn a feature on or off for every store." />
      {refusal && (
        <Alert color="red" variant="light" icon={<IconAlertCircle size="1rem" />}>
          {refusal}
        </Alert>
      )}
      {isLoading ? (
        <PanelSkeleton height={120} label="Loading features" />
      ) : error || !flags ? (
        error && <PlatformErrorState error={error} what="the feature switches" onRetry={reload} />
      ) : (
        <PlatformPanel title="All stores">
          <ul className={styles.list}>
            {flags.map((flag) => (
              <li key={flag.key}>
                <Switch
                  label={flag.name}
                  description={flag.description}
                  checked={flag.enabled}
                  disabled={saving !== null}
                  onChange={(event) => void change(flag.key, event.currentTarget.checked)}
                />
              </li>
            ))}
          </ul>
        </PlatformPanel>
      )}
    </div>
  );
}
