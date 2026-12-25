import type { Metadata } from 'next';
import { requireDocs } from '@/components/docs/access';
import { SECURITY } from '@/components/docs/content';
import { EntryList, PermissionTable } from '@/components/docs/DocsParts';
import { DocsSection, DocsShell } from '@/components/docs/DocsShell';
import { docsMetadata } from '@/components/docs/metadata';

export const dynamic = 'force-dynamic';

/** @returns The page's metadata. */
export const generateMetadata = (): Promise<Metadata> => docsMetadata('security');

/**
 * `/docs/security` — what is shared, with whom, and how to stop.
 *
 * @returns The page.
 */
export default async function SecurityPage(): Promise<React.JSX.Element> {
  await requireDocs();

  return (
    <DocsShell slug="security">
      <EntryList entries={SECURITY} />
      <DocsSection title="Permissions">
        <PermissionTable />
      </DocsSection>
    </DocsShell>
  );
}
