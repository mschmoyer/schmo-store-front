'use client';

import * as React from 'react';
import Link from 'next/link';
import { Text, Title } from '@mantine/core';
import { Card, CardBody, CardFooter, CardHeader } from '@/components/ui';
import type { ConnectedApp, ConnectedApps } from '@/lib/mcp/connected-app';
import { AppPicker } from './AppPicker';
import type { AssistantId } from './setup';
import styles from './AssistantsSection.module.css';

/** `null` while loading, `'failed'` when we could not ask. */
type Loaded = readonly ConnectedApp[] | 'failed' | null;

/**
 * Say how many apps are connected, and when one was last used.
 *
 * @param apps - What we know.
 * @returns One or two sentences.
 */
function summary(apps: Loaded): string {
  if (apps === null) return 'Checking connected apps…';
  if (apps === 'failed') return 'We couldn’t check which apps are connected.';
  if (apps.length === 0) return 'No apps connected yet.';

  const used = apps.flatMap((app) => app.lastUsedAt ?? []).sort().at(-1);
  const when = used && new Date(used).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `${apps.length} ${apps.length === 1 ? 'app' : 'apps'} connected. ${when ? `Last used ${when}.` : 'Not used yet.'}`;
}

export interface AssistantsSectionProps {
  /** The server's address, which only someone who may connect an assistant is given. */
  address: string;
}

/**
 * "Claude and ChatGPT" on the Integrations page: the same picker as `/docs/connect`, and what is connected.
 *
 * @param props - {@link AssistantsSectionProps}
 * @returns The section.
 */
export function AssistantsSection({ address }: AssistantsSectionProps): React.JSX.Element {
  const [app, setApp] = React.useState<AssistantId>('claude');
  const [apps, setApps] = React.useState<Loaded>(null);

  React.useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/admin/connected-apps');
        const body = (await response.json()) as { data?: ConnectedApps };
        setApps(response.ok && body.data ? body.data.apps : 'failed');
      } catch {
        setApps('failed');
      }
    })();
  }, []);

  return (
    <section id="assistants" aria-labelledby="assistants-title">
      <Title order={2} size="h3" mb="md" id="assistants-title">
        Claude and ChatGPT
      </Title>
      <Text size="sm" c="dimmed" mb="lg">
        Check orders, stock and sales from the assistant you already use.
      </Text>
      <Card>
        <CardHeader
          title="Connect an assistant"
          subtitle="Pick your app and copy the setup."
          action={
            <Link href={`/docs/connect?app=${app}`} target="_blank" className={styles.link}>
              Full guide
            </Link>
          }
        />
        <CardBody className={styles.body}>
          <AppPicker address={address} app={app} onPick={setApp} />
        </CardBody>
        <CardFooter align="between" className={styles.connected}>
          <p aria-live="polite">{summary(apps)}</p>
          <Link href="/admin/security" className={styles.link}>
            Manage connected apps
          </Link>
        </CardFooter>
      </Card>
    </section>
  );
}
