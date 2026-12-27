# Connecting assistants (MCP)

Merchants connect Claude, ChatGPT, Claude Code, Codex or any other MCP client to their store at `/mcp`.
The design and the reasons are in `docs/plans/mcp-server.md`. This page is for changing it.

## Switching it on and off

Two switches at `/platform/features`, read on every request by `src/lib/mcp/access.ts`:

| Switch | Who can connect | Docs pages | Footer, sitemap, `/llms.txt` |
|---|---|---|---|
| Neither | Nobody. `/mcp` is a 404 | 404 | No mention |
| `mcp_operators` | Platform operators | Operators only | No mention: one copy is served to everybody |
| `mcp_everyone` | Every merchant | Everyone | Linked |

Changing a switch rebuilds the static marketing pages (`src/app/api/platform/flags/route.ts`). The admin learns
of it from `mcpAddress` in `/api/admin/auth/verify`: null hides every link.

## Where things are

| Path | What |
|---|---|
| `src/app/mcp/route.ts`, `src/lib/mcp/server.ts` | The endpoint: token, limits, permissions, choosing the store |
| `src/lib/mcp/tools/`, `registry.ts` | The tools |
| `src/lib/mcp/scopes.ts` | Permissions, in the words the consent page and the docs use |
| `src/lib/mcp/connections.ts` | Live connections. Ending one here ends it at once |
| `src/lib/auth/oauth/`, `src/app/oauth/` | Sign-in for apps, and the consent page |
| `src/components/docs/`, `src/app/docs/` | The docs site, and the picker the admin shares |
| `plugins/rebelshops-plugin/` | The plugin, laid out as the root of its own repository |

## Adding or changing a tool

1. Write it with `defineTool` in `src/lib/mcp/tools/`, over a service the admin also uses.
2. Start `description` with one plain sentence for merchants. `/docs/tools` shows that sentence; the rest is for
   the assistant.
3. Add it to `registry.ts`. The server, the docs and the tests read that list.

**A tool's name is permanent.** Skills, saved chats and merchants' habits refer to it. So is the address:
changing it makes everybody connect again.

## Changing the docs

- Commands and steps: `setup.ts`. Check the vendor page named beside each one; they change without notice.
- Other words: `content.ts`, `skills.ts`, `pages.ts`. Each string is drawn on the page and in its `.md` version.
- Troubleshooting titles quote our own messages. Reword a message and `content.test.ts` fails until they match.
- What is shared with whom is also in `/privacy` and `docs/privacy-data-map.md`. Change all three.

## Publishing the plugin

It is not published. `/docs/skills` says so until `PLUGIN_REPOSITORY` in `skills.ts` is set.

1. Settle the license. The folder says MIT, which nobody has approved yet.
2. Create a public repository from the contents of `plugins/rebelshops-plugin/`. Its name is permanent too.
3. Install from it in both products, with the commands `installCommands` returns.
4. Set `PLUGIN_REPOSITORY`, and add the install commands to the plugin's `README.md`.

For the vendors' public directories, also add:

- `privacyPolicyUrl` in `.claude-plugin/plugin.json`, and `privacyPolicyURL` and `termsOfServiceURL` in
  `plugin.json`, once those pages are published.
- `extensions["com.openai"].auth` in `mcp.json`: `type: "oauth"`, `client.mode: "cimd"`, and the authorize and
  token addresses from `/.well-known/oauth-authorization-server/api/auth`.

After any change, raise `version` in both manifests and run `claude plugin validate` on
`plugins/rebelshops-plugin` and on `plugins/rebelshops-plugin/plugins/rebelshops`.
