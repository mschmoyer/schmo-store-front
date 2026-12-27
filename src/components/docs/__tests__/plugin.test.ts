/**
 * @jest-environment node
 */

/** The plugin folder, which is copied out to a repository of its own and so has to be right by itself. */

import fs from 'node:fs';
import path from 'node:path';
import { TOOLS } from '@/lib/mcp/registry';
import { SKILLS } from '../skills';

const ROOT = path.join(process.cwd(), 'plugins/rebelshops-plugin');
const PLUGIN = path.join(ROOT, 'plugins/rebelshops');

const read = (...parts: string[]): string => fs.readFileSync(path.join(...parts), 'utf8');
const json = (...parts: string[]) => JSON.parse(read(...parts));
const skill = (id: string): string => read(PLUGIN, 'skills', id, 'SKILL.md');

const names = TOOLS.map(({ name }) => name);

describe('skills', () => {
  it('are the ones the docs describe', () => {
    expect(fs.readdirSync(path.join(PLUGIN, 'skills')).sort()).toEqual(SKILLS.map(({ id }) => id).sort());
    for (const { id } of SKILLS) expect(read(PLUGIN, 'README.md')).toContain(`\`${id}\``);
  });

  it.each(SKILLS.map(({ id }) => id))('%s says when to use it, and uses only tools that exist', (id) => {
    const text = skill(id);
    const [, front] = text.split('---\n');
    expect(front).toMatch(new RegExp(`^name: ${id}\ndescription: .+ Use when .+\n$`));

    // The first argument of every “Call `x`”, and anything else that looks like a tool.
    const called = [...text.matchAll(/\b[Cc]all(?:\*\*)? `([a-z_]+)`/g)].map((match) => match[1]);
    const named = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((match) => match[1]);
    const fields = ['not_in_shipstation', 'quote_id', 'lower_in_shipstation'];
    expect(called.length).toBeGreaterThan(0);
    for (const name of [...called, ...named.filter((each) => !fields.includes(each))]) expect(names).toContain(name);
  });

  it.each(SKILLS.map(({ id }) => id))('%s works for any assistant, and sells nothing', (id) => {
    expect(skill(id)).not.toMatch(/claude|anthropic|chatgpt|openai|codex|gemini|copilot/i);
    expect(skill(id)).not.toMatch(/upgrade|subscri|billing|pricing plan/i);
  });

  it('adds an order only after the preview was read back and agreed to', () => {
    const text = skill('record-order');
    const steps = ['Call `preview_order`', 'Read the whole preview back', 'Ask whether to add it, and wait', 'Call `create_order`'];
    const places = steps.map((step) => text.indexOf(step));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(text).toMatch(/Go on only after a clear yes to this preview/);
  });
});

describe('manifests', () => {
  const claude = json(PLUGIN, '.claude-plugin/plugin.json');
  const portable = json(PLUGIN, 'plugin.json');

  it('agree with each other', () => {
    for (const field of ['name', 'version', 'description', 'author', 'homepage', 'license']) {
      expect({ [field]: portable[field] }).toEqual({ [field]: claude[field] });
    }
    for (const marketplace of [json(ROOT, '.claude-plugin/marketplace.json'), json(ROOT, '.agents/plugins/marketplace.json')]) {
      // The install commands in `skills.ts` name both.
      expect(marketplace.name).toBe('rebelshops');
      expect(marketplace.plugins.map((plugin: { name: string }) => plugin.name)).toEqual([claude.name]);
      const { source } = marketplace.plugins[0];
      expect(path.join(ROOT, typeof source === 'string' ? source : source.path)).toBe(PLUGIN);
    }
  });

  it('connect to the live server, the only address that is ever published', () => {
    for (const file of ['.mcp.json', 'mcp.json']) {
      expect(Object.keys(json(PLUGIN, file).mcpServers)).toEqual(['rebelshops']);
      expect(json(PLUGIN, file).mcpServers.rebelshops.url).toBe('https://rebelshops.com/mcp');
    }
  });

  it('point at files that are there', () => {
    const { composerIcon, logo } = portable.extensions['com.openai'].interface;
    for (const file of [composerIcon, logo]) expect(fs.existsSync(path.join(PLUGIN, file))).toBe(true);
  });
});
