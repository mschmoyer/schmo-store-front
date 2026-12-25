/** The plugin's skills as the docs describe them. A test holds this list to `plugins/rebelshops-plugin`. */

/** One skill. */
export interface Skill {
  /** Its folder name in the plugin. */
  id: string;
  title: string;
  text: string;
  /** Something to type that starts it, and that works without it too. */
  ask: string;
}

/** Every skill, in the order a merchant meets them. */
export const SKILLS: readonly Skill[] = [
  {
    id: 'morning-check',
    title: 'Morning check',
    text: 'New, late and held orders, anything missing from ShipStation, and low stock.',
    ask: 'What needs my attention this morning?',
  },
  {
    id: 'sales-review',
    title: 'Sales review',
    text: 'This period against the last one, and what changed.',
    ask: 'How are sales this month, and what changed?',
  },
  {
    id: 'add-product',
    title: 'Add a product',
    text: 'Asks for what a good listing needs, then saves a draft for you to publish.',
    ask: 'Help me add a new product.',
  },
  {
    id: 'record-order',
    title: 'Record an order',
    text: 'For phone and in-person sales you’ve already been paid for. Reads the order back before adding it.',
    ask: 'Add a phone order I just took.',
  },
  {
    id: 'fix-sync',
    title: 'Fix a sync',
    text: 'Explains each product problem and how to clear it.',
    ask: 'Why are some products not syncing from ShipStation?',
  },
];

/**
 * The public repository the plugin installs from, as `owner/name`.
 *
 * Null until it exists. An install command that fails is worse than none, so nothing shows one before then.
 */
export const PLUGIN_REPOSITORY: string | null = null;

/** A command and the app it is for. */
export interface InstallCommand {
  app: string;
  snippet: string;
}

/**
 * How to install the plugin.
 *
 * https://code.claude.com/docs/en/plugins/create-marketplace.md and
 * https://developers.openai.com/plugins/build/plugins.md. Both were run against the folder on disk.
 *
 * @param repository - {@link PLUGIN_REPOSITORY}.
 * @returns One command per app, or none while the plugin has no home.
 */
export function installCommands(repository: string | null = PLUGIN_REPOSITORY): readonly InstallCommand[] {
  if (!repository) return [];
  return [
    {
      app: 'Claude Code',
      snippet: `claude plugin marketplace add ${repository} && claude plugin install rebelshops@rebelshops`,
    },
    {
      app: 'Codex',
      snippet: `codex plugin marketplace add ${repository} && codex plugin add rebelshops@rebelshops`,
    },
  ];
}

/** Said on `/docs/skills` until there is something to install. */
export const NOT_PUBLISHED =
  'The plugin that adds these skills isn’t published yet. You can ask for the same jobs now, in your own words, with the connection alone.';
