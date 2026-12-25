/**
 * @jest-environment node
 */

/** What the consent page says about an app. Every wrong answer here is a merchant trusting a stranger. */

import { appHost, appName, isRecognisedApp, returnAddress } from '../apps';

describe('recognising an app', () => {
  it.each([
    'https://claude.ai/oauth/claude-code-client-metadata',
    'https://chatgpt.com/oauth/client.json',
    'https://CLAUDE.ai/anything',
  ])('knows %s', (clientId) => expect(isRecognisedApp(clientId)).toBe(true));

  it.each([
    ['a longer host that starts the same', 'https://claude.ai.evil.example/client.json'],
    ['a subdomain, which could be anybody’s', 'https://pages.claude.ai/client.json'],
    ['a host that ends the same', 'https://notclaude.ai/client.json'],
    ['a name in front of the real host', 'https://claude.ai@evil.example/client.json'],
    ['another port', 'https://claude.ai:8443/client.json'],
    ['a look-alike letter', 'https://cl\u0430ude.ai/client.json'],
    ['a trailing dot', 'https://claude.ai./client.json'],
    ['the name with no address', 'claude.ai'],
    ['an address anybody on the network could answer for', 'http://claude.ai/client.json'],
  ])('does not know %s', (_what, clientId) => expect(isRecognisedApp(clientId)).toBe(false));

  it('shows a look-alike letter for what it is', () => {
    expect(appHost('https://cl\u0430ude.ai/client.json')).toMatch(/^xn--/);
  });
});

describe('an app’s own name', () => {
  it('cannot reverse, hide or break up the text around it', () => {
    expect(appName('Claude\u202E\u200B\n\nTrusted by RebelShops')).toBe('Claude Trusted by RebelShops');
  });

  it('cannot push the address off the screen', () => {
    expect(appName('Claude '.repeat(50)).length).toBeLessThanOrEqual(60);
  });

  it('is never blank', () => {
    for (const claimed of ['', ' \u200B ', null, 7]) expect(appName(claimed)).toBe('Unnamed app');
  });
});

describe('where the merchant is sent back to', () => {
  it.each([
    ['http://127.0.0.1:41999/callback', '127.0.0.1:41999', true],
    ['http://localhost:3118/callback', 'localhost:3118', true],
    ['http://[::1]:5000/', '[::1]:5000', true],
    ['cursor://anysphere.cursor/callback', 'cursor:', true],
    ['https://claude.ai/api/mcp/auth_callback', 'claude.ai', false],
    ['https://localhost.evil.example/callback', 'localhost.evil.example', false],
  ])('is shown for %s', (redirectUri, label, local) => {
    expect(returnAddress(redirectUri)).toEqual({ label, local });
  });
});
