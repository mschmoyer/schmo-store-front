import type { Metadata } from 'next';
import { requireDocs } from '@/components/docs/access';
import { AskCards } from '@/components/docs/AskCards';
import { EntryList, Paragraphs } from '@/components/docs/DocsParts';
import { DocsSection, DocsShell } from '@/components/docs/DocsShell';
import { NOT_PUBLISHED, SKILLS, installCommands } from '@/components/docs/skills';
import { docsMetadata } from '@/components/docs/metadata';

export const dynamic = 'force-dynamic';

/** @returns The page's metadata. */
export const generateMetadata = (): Promise<Metadata> => docsMetadata('skills');

/**
 * `/docs/skills` — what each skill does, and how to install them once there is a plugin to install.
 *
 * @returns The page.
 */
export default async function SkillsPage(): Promise<React.JSX.Element> {
  await requireDocs();
  const installs = installCommands();

  return (
    <DocsShell slug="skills">
      <EntryList entries={SKILLS} />
      {installs.length > 0 ? (
        <DocsSection title="Install the plugin">
          <Paragraphs lines={installs.map(({ app, snippet }) => `**${app}:** \`${snippet}\``)} />
        </DocsSection>
      ) : null}
      <DocsSection title={installs.length > 0 ? 'Try them' : 'Try them now'}>
        <Paragraphs lines={installs.length > 0 ? [] : [NOT_PUBLISHED]} />
        <AskCards questions={SKILLS.map((skill) => skill.ask)} />
      </DocsSection>
    </DocsShell>
  );
}
