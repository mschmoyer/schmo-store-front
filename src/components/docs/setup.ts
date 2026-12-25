/**
 * How to connect each app. The only place these commands and steps are written: `/docs/connect`, its
 * Markdown version and the admin all draw them from here. Safe in the browser.
 *
 * Steps and notes use the light Markdown that `Inline` understands. Checked against the vendors' own docs
 * on 2026-12-25; the page for each is named beside it.
 *
 * Nothing here holds a secret, and nothing may: sign-in happens in the browser.
 */

/** The apps we have steps for. Used in links such as `/docs/connect?app=codex`, so a name is permanent. */
export const ASSISTANTS = ['claude', 'chatgpt', 'claude-code', 'codex', 'any'] as const;

/** One of {@link ASSISTANTS}. */
export type AssistantId = (typeof ASSISTANTS)[number];

/** How to connect one app. */
export interface AssistantSetup {
  id: AssistantId;
  name: string;
  /** Shown on screen, and copied exactly as shown. */
  snippet: string;
  copyLabel: string;
  /** A link that opens the app with our details filled in. */
  open?: { label: string; href: string };
  /** At most five. */
  steps: readonly string[];
  note: string;
}

/**
 * Whether a value names an app.
 *
 * @param value - Anything, usually from the address bar.
 * @returns `true` for a known one.
 */
export function isAssistantId(value: unknown): value is AssistantId {
  return ASSISTANTS.includes(value as AssistantId);
}

/**
 * Claude's own link for adding a connector by address. It only fills the form in; the person still confirms.
 *
 * https://claude.com/docs/connectors/building/directory-vs-custom.md, "Custom connector install link".
 *
 * @param address - The server's address.
 * @returns The link.
 */
function addToClaude(address: string): string {
  const query = new URLSearchParams({
    modal: 'add-custom-connector',
    connectorName: 'RebelShops',
    connectorUrl: address,
  });
  return `https://claude.ai/customize/connectors?${query}`;
}

/**
 * Steps for every app.
 *
 * @param address - The server's address, from `mcpAddress()`.
 * @returns One entry per app, in tab order.
 */
export function assistantSetups(address: string): readonly AssistantSetup[] {
  // https://code.claude.com/docs/en/mcp.md. `--scope user` makes it available outside the current folder.
  const claudeCode = `claude mcp add --transport http --scope user rebelshops ${address}`;
  // https://learn.chatgpt.com/docs/extend/mcp.md, and `codex mcp add --help`.
  const codex = `codex mcp add rebelshops --url ${address}`;

  return [
    {
      // https://claude.com/docs/connectors/custom/add-unlisted.md
      id: 'claude',
      name: 'Claude',
      snippet: address,
      copyLabel: 'Copy address',
      open: { label: 'Add to Claude', href: addToClaude(address) },
      steps: [
        'Choose **Add to Claude**. It opens Claude with the name and address filled in.',
        'Choose **Add**, then **Connect**. If Claude shows **Continue** first, choose that.',
        'Sign in to RebelShops and approve what Claude can see.',
      ],
      note: 'To add it by hand, open **Customize**, **Connectors**, **Add**, **Add custom connector**, and paste the address. Claude’s Free plan allows one custom connector. On Team and Enterprise, an owner adds it first, in **Organization settings**.',
    },
    {
      // https://developers.openai.com/plugins/deploy/connect-chatgpt.md, "Add the MCP server". OpenAI
      // documents no link that fills this in.
      id: 'chatgpt',
      name: 'ChatGPT',
      snippet: address,
      copyLabel: 'Copy address',
      steps: [
        'Open [chatgpt.com/plugins](https://chatgpt.com/plugins), choose the plus button, then **Add custom MCP server**.',
        'Name it RebelShops, add a short description, and paste the address under **Connection**.',
        'Read the warning, choose **I understand and want to continue**, then **Create as a plugin**.',
        'Install the plugin, then sign in to RebelShops and approve what ChatGPT can see.',
        'In a new chat, type **@** and pick RebelShops.',
      ],
      note: 'Some ChatGPT plans and workspaces don’t allow custom servers. If you don’t see the option, ask whoever manages your workspace.',
    },
    {
      // https://code.claude.com/docs/en/mcp.md, "Authenticate from the command line".
      id: 'claude-code',
      name: 'Claude Code',
      snippet: claudeCode,
      copyLabel: 'Copy command',
      steps: [
        'Paste the command into your terminal.',
        'Run `claude mcp login rebelshops`, and sign in when your browser opens.',
        'Ask Claude Code about your store.',
      ],
      note: 'This adds RebelShops to every project on this computer.',
    },
    {
      // https://learn.chatgpt.com/docs/extend/mcp.md
      id: 'codex',
      name: 'Codex',
      snippet: codex,
      copyLabel: 'Copy command',
      steps: [
        'Paste the command into your terminal.',
        'If your browser doesn’t open, run `codex mcp login rebelshops`.',
        'Sign in to RebelShops. Codex asks for every permission, so check which ones are ticked before you choose **Connect**.',
      ],
      note: 'The ChatGPT desktop app and the Codex editor extension on this computer use the same setup.',
    },
    {
      id: 'any',
      name: 'Any assistant',
      snippet: `Connect me to my RebelShops store.

It is a remote MCP server: ${address}
It uses OAuth. I sign in through my browser. Never ask me for a password, code or API key.

Work out which app you are running in, then:
- Claude Code: run "${claudeCode}", then "claude mcp login rebelshops".
- Codex: run "${codex}", then "codex mcp login rebelshops".
- Claude on the web or desktop: guide me to Customize > Connectors > Add > Add custom connector, and give me the address to paste.
- ChatGPT: guide me to chatgpt.com/plugins > plus button > Add custom MCP server, and give me the address to paste.
- Anything else: add a remote MCP server over streamable HTTP with that address.

When it's connected, call get_store_overview, then tell me my store's name and today's orders.`,
      copyLabel: 'Copy setup instructions',
      steps: [
        'Paste the instructions into your assistant.',
        'It sets itself up, or tells you exactly where to click.',
        'Sign in to RebelShops when your browser opens.',
      ],
      note: 'The instructions contain no password or key, so they’re safe to paste.',
    },
  ];
}
