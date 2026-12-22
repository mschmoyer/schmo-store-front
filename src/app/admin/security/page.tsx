import type { Metadata } from 'next';
import { safeReturnPath } from '@/lib/auth/request-origin';
import { SecuritySettings } from './SecuritySettings';

export const metadata: Metadata = { title: 'Security' };

interface SecurityPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

/**
 * `/admin/security` — second factors, signed-in devices and recent activity.
 *
 * @param props - {@link SecurityPageProps}; `next` is where to offer to return once a factor is set up.
 * @returns The page.
 */
export default async function SecurityPage({ searchParams }: SecurityPageProps): Promise<React.ReactElement> {
  const next = safeReturnPath((await searchParams).next, '');
  return <SecuritySettings next={next || undefined} />;
}
