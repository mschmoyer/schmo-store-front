/**
 * @jest-environment node
 */

/** What the docs say, held to what the server does. */

import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from '@/lib/mcp/registry';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import { FIXES } from '../content';
import { docsMarkdown, llmsText } from '../markdown';
import { DOCS_PAGES } from '../pages';
import { assistantSetups } from '../setup';
import { NOT_PUBLISHED, installCommands } from '../skills';
import { docsTools } from '../tools';

const ADDRESS = 'https://rebelshops.com/mcp';

/** Every source file under a folder, without tests and comments. */
const source = (folder: string): string =>
  fs
    .readdirSync(path.join(process.cwd(), folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
    .map((file) => fs.readFileSync(path.join(process.cwd(), folder, file), 'utf8'))
    .join('\n')
    .replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

describe('tools', () => {
  it('lists every tool there is, with the permission the approval page names', () => {
    const page = docsMarkdown('tools', ADDRESS);
    expect(TOOLS.length).toBeGreaterThan(0);
    for (const tool of TOOLS) {
      expect(page).toContain(`### ${tool.title}\n\n\`${tool.name}\``);
      expect(page).toContain(`- Permission: ${MCP_SCOPES[tool.scope].label}\n- Try: “${tool.example}”`);
    }
  });

  it('shows one plain sentence about each, not its advice to the assistant', () => {
    for (const { name, summary } of docsTools()) {
      expect({ name, ends: summary.at(-1) }).toEqual({ name, ends: '.' });
      expect({ name, plain: !/[`_]/.test(summary) }).toEqual({ name, plain: true });
      expect({ name, short: summary.length < 160 }).toEqual({ name, short: true });
    }
  });

  it('names only tools that exist in the text people paste', () => {
    const named = assistantSetups(ADDRESS).flatMap(({ snippet }) => snippet.match(/\b[a-z]+(_[a-z]+)+\b/g) ?? []);
    expect(named.length).toBeGreaterThan(0);
    const names = TOOLS.map(({ name }) => name);
    for (const name of named) expect(names).toContain(name);
  });
});

describe('troubleshooting', () => {
  /** Said by Claude, Claude Code or ChatGPT, or not a message at all. */
  const THEIRS = [
    'Needs authentication',
    'Add custom connector is missing',
    'Add custom MCP server is missing',
    'The assistant made up an answer',
    'Items sold at a stall are back on sale',
  ];

  it('quotes only messages we still send', () => {
    const ours = source('src/lib/mcp') + source('src/app/mcp') + source('src/lib/auth/oauth') + source('src/app/oauth');
    for (const { title } of FIXES) if (!THEIRS.includes(title)) expect(ours).toContain(title);
  });
});

describe('Markdown', () => {
  it.each(DOCS_PAGES)('writes $slug in full', ({ slug, title, lede }) => {
    const page = docsMarkdown(slug, ADDRESS);
    expect(page.startsWith(`# ${title}\n\n${lede}\n\n`)).toBe(true);
    expect(page).toContain('\n## ');
    expect(page).not.toMatch(/undefined|\[object/);
  });

  it('lists every page in llms.txt, at the Markdown address', () => {
    const list = llmsText('https://rebelshops.com', ADDRESS);
    expect(list.startsWith('# RebelShops\n')).toBe(true);
    for (const { slug } of DOCS_PAGES) expect(list).toContain(`(https://rebelshops.com/docs/${slug}.md)`);
  });

  it('never talks about plans or upgrades of ours to an assistant', () => {
    const everything = DOCS_PAGES.map(({ slug }) => docsMarkdown(slug, ADDRESS)).join('\n');
    expect(everything).not.toMatch(/\bupgrade|\$19\.99|\$1 for|per month|free trial/i);
  });
});

describe('installing the plugin', () => {
  it('shows no command until there is somewhere to install from', () => {
    expect(installCommands(null)).toEqual([]);
    expect(docsMarkdown('skills', ADDRESS)).toContain(NOT_PUBLISHED);
    expect(docsMarkdown('skills', ADDRESS)).not.toMatch(/plugin (marketplace|install|add)/);
  });

  it('names the repository in each command once there is', () => {
    const commands = installCommands('someone/somewhere').map(({ snippet }) => snippet);
    expect(commands).toEqual([
      'claude plugin marketplace add someone/somewhere && claude plugin install rebelshops@rebelshops',
      'codex plugin marketplace add someone/somewhere && codex plugin add rebelshops@rebelshops',
    ]);
  });
});
