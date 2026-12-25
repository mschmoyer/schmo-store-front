/** Every docs page as Markdown, for people who paste it into an assistant and for assistants that fetch it. */

import { MCP_SCOPES } from '@/lib/mcp/scopes';
import { APPROVAL, FIRST_QUESTIONS, FIXES, NEVER, SECURITY, type Entry } from './content';
import { DOCS_PAGES, docsPage, type DocsSlug } from './pages';
import { assistantSetups } from './setup';
import { NOT_PUBLISHED, SKILLS, installCommands } from './skills';
import { docsTools } from './tools';

const sections = (entries: readonly Entry[]): string =>
  entries.map(({ title, text }) => `## ${title}\n\n${text}`).join('\n\n');

const bullets = (lines: readonly string[]): string => lines.map((line) => `- ${line}`).join('\n');

const code = (text: string): string => `\`\`\`text\n${text}\n\`\`\``;

/** What each permission starts as. */
const permissions = (): string =>
  bullets(Object.values(MCP_SCOPES).map(({ label, optIn }) => `${label}: ${optIn ? 'not ticked' : 'ticked'} at first`));

/** Each page below its heading. */
const BODIES: Record<DocsSlug, (address: string) => string> = {
  connect: (address) =>
    [
      ...assistantSetups(address).map(
        ({ name, snippet, open, steps, note }) =>
          `## ${name}\n\n${code(snippet)}\n\n${open ? `[${open.label}](${open.href})\n\n` : ''}${steps
            .map((step, index) => `${index + 1}. ${step}`)
            .join('\n')}\n\n${note}`
      ),
      `## What you’ll approve\n\n${APPROVAL.join('\n\n')}\n\n${permissions()}`,
      `## Things to ask first\n\n${bullets(FIRST_QUESTIONS)}`,
    ].join('\n\n'),
  tools: () => {
    const list = (writes: boolean): string =>
      docsTools()
        .filter((tool) => tool.writes === writes)
        .map(
          ({ title, name, summary, example, permission }) =>
            `### ${title}\n\n\`${name}\`. ${summary}\n\n- Permission: ${permission}\n- Try: “${example}”`
        )
        .join('\n\n');
    return `## Look things up\n\n${list(false)}\n\n## Make changes\n\n${list(true)}\n\n## What it can never do\n\n${NEVER}`;
  },
  skills: () => {
    const installs = installCommands().map(({ app, snippet }) => `### ${app}\n\n${code(snippet)}`);
    return [
      ...SKILLS.map(({ title, text, ask }) => `## ${title}\n\n${text}\n\nTry: “${ask}”`),
      ...(installs.length > 0 ? ['## Install the plugin', ...installs] : [NOT_PUBLISHED]),
    ].join('\n\n');
  },
  security: () => `${sections(SECURITY)}\n\n## Permissions\n\n${permissions()}`,
  troubleshooting: () => sections(FIXES),
};

/**
 * Write one page.
 *
 * @param slug - Which.
 * @param address - The server's address.
 * @returns Markdown.
 */
export function docsMarkdown(slug: DocsSlug, address: string): string {
  const { title, lede } = docsPage(slug);
  return `# ${title}\n\n${lede}\n\n${BODIES[slug](address)}\n`;
}

/**
 * Write `/llms.txt`, in the shape https://llmstxt.org describes.
 *
 * @param origin - The site's origin.
 * @param address - The server's address.
 * @returns Markdown.
 */
export function llmsText(origin: string, address: string): string {
  const pages = DOCS_PAGES.map(({ slug, title, lede }) => `[${title}](${origin}/docs/${slug}.md): ${lede}`);
  return `# RebelShops

> Online stores for merchants who ship with ShipStation. A merchant can connect an assistant to their own store.

The server is at ${address}. It is a remote MCP server over streamable HTTP. The merchant signs in through a browser, and there is no key to paste.

## Docs

${bullets(pages)}
`;
}
