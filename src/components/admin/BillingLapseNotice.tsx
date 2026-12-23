'use client';

import type React from 'react';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@mantine/core';
import type { BillingLapse } from '@/lib/billing/grace';
import { BillingLapseAlert } from './BillingLapseAlert';

/** The part of `GET /api/billing/status` this reads. */
interface LapseStatus {
  lapse: BillingLapse | null;
  canSubscribe: boolean;
}

/** Props for {@link BillingLapseNotice}. */
export interface BillingLapseNoticeProps {
  /** Shown when there is no lapse, or it could not be checked. */
  children: React.ReactNode;
}

/**
 * The dashboard's billing warning. It replaces the coupon notices rather than joining them: after a
 * failed payment both would ask for a card, with two different dates.
 *
 * @param props - {@link BillingLapseNoticeProps}
 * @returns The warning, or `children`.
 */
export function BillingLapseNotice({ children }: BillingLapseNoticeProps): React.ReactElement | null {
  const [status, setStatus] = useState<LapseStatus | 'loading' | 'unknown'>('loading');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let next: LapseStatus | 'unknown' = 'unknown';
      try {
        const json = await (await fetch('/api/billing/status')).json();
        if (json.success) next = json.data as LapseStatus;
      } catch {
        // `children` report their own billing failures, so falling back to them stays honest.
      }
      if (!cancelled) setStatus(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (status === 'loading') return null;
  if (status === 'unknown' || !status.lapse) return <>{children}</>;

  return (
    <BillingLapseAlert lapse={status.lapse} canSubscribe={status.canSubscribe}>
      <Button component={Link} href="/admin/billing" size="xs">
        Go to billing
      </Button>
    </BillingLapseAlert>
  );
}
