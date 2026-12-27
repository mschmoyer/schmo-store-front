import type { Metadata } from 'next';
import { requireDocs } from '@/components/docs/access';
import { NEVER } from '@/components/docs/content';
import { Paragraphs, ToolTable } from '@/components/docs/DocsParts';
import { DocsSection, DocsShell } from '@/components/docs/DocsShell';
import { docsTools } from '@/components/docs/tools';
import { docsMetadata } from '@/components/docs/metadata';

export const dynamic = 'force-dynamic';

/** @returns The page's metadata. */
export const generateMetadata = (): Promise<Metadata> => docsMetadata('tools');

/**
 * `/docs/tools` — every tool, read from the registry so it cannot fall behind.
 *
 * @returns The page.
 */
export default async function ToolsPage(): Promise<React.JSX.Element> {
  await requireDocs();
  const tools = docsTools();

  return (
    <DocsShell slug="tools">
      <DocsSection title="Look things up">
        <ToolTable tools={tools.filter((tool) => !tool.writes)} />
      </DocsSection>
      <DocsSection title="Make changes">
        <ToolTable tools={tools.filter((tool) => tool.writes)} />
      </DocsSection>
      <DocsSection title="What it can never do">
        <Paragraphs lines={[NEVER]} />
      </DocsSection>
    </DocsShell>
  );
}
