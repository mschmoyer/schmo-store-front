import type { Metadata } from 'next';
import { requireDocs } from '@/components/docs/access';
import { AskCards } from '@/components/docs/AskCards';
import { APPROVAL, FIRST_QUESTIONS } from '@/components/docs/content';
import { DocsPicker } from '@/components/docs/DocsPicker';
import { DocsSection, DocsShell } from '@/components/docs/DocsShell';
import { ExampleApproval, ExampleChat } from '@/components/docs/Examples';
import { docsMetadata } from '@/components/docs/metadata';
import { Paragraphs } from '@/components/docs/DocsParts';
import { isAssistantId } from '@/components/docs/setup';
import { mcpAddress } from '@/lib/mcp/address';
import styles from './page.module.css';

export const dynamic = 'force-dynamic';

/** @returns The page's metadata. */
export const generateMetadata = (): Promise<Metadata> => docsMetadata('connect');

interface ConnectPageProps {
  searchParams: Promise<{ app?: string | string[] }>;
}

/**
 * `/docs/connect` — pick an app, copy its setup, follow at most five steps.
 *
 * @param props - {@link ConnectPageProps}; `app` chooses the tab.
 * @returns The page.
 */
export default async function ConnectPage({ searchParams }: ConnectPageProps): Promise<React.JSX.Element> {
  await requireDocs();
  const { app } = await searchParams;

  return (
    <DocsShell slug="connect" aside={<ExampleChat />}>
      <DocsPicker address={mcpAddress()} initial={isAssistantId(app) ? app : 'claude'} />
      <DocsSection title="What you’ll approve">
        <div className={styles.approval}>
          <Paragraphs lines={APPROVAL} />
          <ExampleApproval />
        </div>
      </DocsSection>
      <DocsSection title="Things to ask first">
        <AskCards questions={FIRST_QUESTIONS} />
      </DocsSection>
    </DocsShell>
  );
}
