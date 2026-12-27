import type { Metadata } from 'next';
import { requireDocs } from '@/components/docs/access';
import { FIXES } from '@/components/docs/content';
import { EntryList } from '@/components/docs/DocsParts';
import { DocsShell } from '@/components/docs/DocsShell';
import { docsMetadata } from '@/components/docs/metadata';

export const dynamic = 'force-dynamic';

/** @returns The page's metadata. */
export const generateMetadata = (): Promise<Metadata> => docsMetadata('troubleshooting');

/**
 * `/docs/troubleshooting` — fixes, by the message the merchant sees.
 *
 * @returns The page.
 */
export default async function TroubleshootingPage(): Promise<React.JSX.Element> {
  await requireDocs();

  return (
    <DocsShell slug="troubleshooting">
      <EntryList entries={FIXES} />
    </DocsShell>
  );
}
