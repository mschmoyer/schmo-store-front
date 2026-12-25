'use client';

import * as React from 'react';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { PanelSkeleton } from '@/components/admin/AdminSkeletons';
import { BackupCodes } from '@/components/auth';
import authStyles from '@/components/auth/Auth.module.css';
import { Button, Card, CardBody, CardHeader } from '@/components/ui';
import { ConnectedAppsCard } from './ConnectedAppsCard';
import { FactorsCard, type FactorState } from './FactorsCard';
import { SessionsCard } from './SessionsCard';
import { useConnectedApps } from './useConnectedApps';

interface SecuritySettingsProps {
  /** Where the merchant was headed when they were asked to set up a factor. */
  next?: string;
}

/**
 * The security page's state: which factors exist, and any backup codes that still need saving.
 *
 * @param props - {@link SecuritySettingsProps}
 * @returns The page body.
 */
export function SecuritySettings({ next }: SecuritySettingsProps): React.ReactElement {
  const [factors, setFactors] = React.useState<FactorState | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  /** Bumped whenever something happens that the activity list should now show. */
  const [revision, setRevision] = React.useState(0);
  const connected = useConnectedApps();

  const load = React.useCallback(async (): Promise<void> => {
    try {
      const response = await fetch('/api/auth/mfa', { cache: 'no-store' });
      const body = (await response.json()) as { data?: FactorState };
      if (!body.data) throw new Error('No data');
      setFactors(body.data);
      setFailed(false);
      setRevision((current) => current + 1);
    } catch {
      setFailed(true);
    }
  }, []);

  React.useEffect(() => {
    void (async () => load())();
  }, [load]);

  const onChanged = (newCodes?: string[] | null): void => {
    if (newCodes) setCodes(newCodes);
    void load();
  };

  const onDisconnected = (): void => {
    void connected.reload();
    setRevision((current) => current + 1);
  };

  const protectedNow = factors !== null && (factors.totp || factors.passkeys.length > 0);

  return (
    <div className={authStyles.stack}>
      <AdminPageHeader
        title="Security"
        description="Google signs you in. A second step protects payouts and connected accounts."
        actions={
          next && protectedNow && !codes ? <Button href={next}>Continue where you left off</Button> : undefined
        }
      />
      {codes ? (
        <Card accent>
          <CardHeader
            title="Save your backup codes"
            titleAs="h2"
            subtitle="Each works once, if you lose your phone or passkey. We can’t show them again."
          />
          <CardBody>
            <BackupCodes codes={codes} onSaved={() => setCodes(null)} />
          </CardBody>
        </Card>
      ) : null}
      {failed ? (
        <p className={authStyles.error} role="alert">
          Your security settings didn’t load.{' '}
          <Button variant="link" onClick={() => void load()}>
            Try again
          </Button>
        </p>
      ) : null}
      {factors ? (
        <FactorsCard factors={factors} onChanged={onChanged} />
      ) : failed ? null : (
        <PanelSkeleton height={220} label="Loading security settings" />
      )}
      <ConnectedAppsCard connected={connected} onDisconnected={onDisconnected} />
      <SessionsCard revision={revision} apps={connected.apps.length} onAppsEnded={onDisconnected} />
    </div>
  );
}
