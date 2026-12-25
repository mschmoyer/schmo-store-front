/** The commands and steps a merchant copies. */

import { ASSISTANTS, assistantSetups, isAssistantId } from '../setup';

const LIVE = 'https://rebelshops.com/mcp';
const setups = assistantSetups(LIVE);
const setup = (id: string) => setups.find((each) => each.id === id)!;

it('copies exactly what each app needs', () => {
  expect(setups.map(({ id }) => id)).toEqual(ASSISTANTS);
  expect(setup('claude').snippet).toBe(LIVE);
  expect(setup('chatgpt').snippet).toBe(LIVE);
  expect(setup('claude-code').snippet).toBe(`claude mcp add --transport http --scope user rebelshops ${LIVE}`);
  expect(setup('codex').snippet).toBe(`codex mcp add rebelshops --url ${LIVE}`);
});

it('gives any assistant the same address and commands as the tabs do', () => {
  const { snippet } = setup('any');
  for (const line of [LIVE, setup('claude-code').snippet, setup('codex').snippet]) expect(snippet).toContain(line);
});

it('opens Claude with the name and address filled in', () => {
  const link = new URL(setup('claude').open!.href);
  expect(link.origin + link.pathname).toBe('https://claude.ai/customize/connectors');
  expect(Object.fromEntries(link.searchParams)).toEqual({
    modal: 'add-custom-connector',
    connectorName: 'RebelShops',
    connectorUrl: LIVE,
  });
});

it('uses the address it is given, so a local or staging copy never sends anyone to the live store', () => {
  const local = JSON.stringify(assistantSetups('http://localhost:3000/mcp'));
  expect(local).not.toContain('rebelshops.com');
  expect(local.match(/localhost(:|%3A)3000/g)!.length).toBeGreaterThanOrEqual(ASSISTANTS.length);
});

it.each(ASSISTANTS)('keeps %s to five steps, with nothing secret to copy', (id) => {
  const { snippet, steps, open } = setup(id);
  expect(steps.length).toBeGreaterThan(0);
  expect(steps.length).toBeLessThanOrEqual(5);
  expect(`${snippet} ${open?.href ?? ''}`).not.toMatch(/bearer|authorization:|--header|token|secret|client_id/i);
});

it('takes an app from an address only when it knows it', () => {
  expect(isAssistantId('codex')).toBe(true);
  for (const value of ['Codex', '', undefined, ['codex']]) expect(isAssistantId(value)).toBe(false);
});
