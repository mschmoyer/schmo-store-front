/**
 * What the docs say, apart from the setup steps (`setup.ts`) and the tools (`tools.ts`).
 *
 * Text uses the light Markdown that `Inline` understands, so a page and its `.md` version are one source.
 */

import { appError } from '@/lib/auth/oauth/errors';

/** A heading and what goes under it. */
export interface Entry {
  title: string;
  text: string;
}

/** What the approval page asks, on `/docs/connect`. */
export const APPROVAL: readonly string[] = [
  'After you sign in and pass your second step, RebelShops shows which app is asking and what it wants.',
  'Adding products or orders, starting a sync, and seeing shoppers’ contact details all start unticked. Tick them then, or later when the assistant asks.',
  'A connection lasts 90 days. End it sooner from **Security** in your admin.',
];

/** Questions to try first. Each is answered by a tool that exists. */
export const FIRST_QUESTIONS: readonly string[] = [
  'Any new orders I should look at?',
  'How did this week compare with last week?',
  'Which products are running low?',
  'Is anything stuck on its way to ShipStation?',
  'What sold best this month?',
  'Draft a product from this description:',
];

/** What no tool does. */
export const NEVER =
  'No tool can touch payouts, refunds, your subscription, your ShipStation key, sign-in settings or account deletion. Those stay in your admin.';

/** `/docs/security`. */
export const SECURITY: readonly Entry[] = [
  {
    title: 'You sign in with RebelShops',
    text: 'The assistant never sees your password or your Google account. Every new connection needs your second step.',
  },
  {
    title: 'One app, the stores you tick',
    text: 'A connection works for one app and the stores you approved. A store you open later isn’t added to it.',
  },
  {
    title: 'Shoppers’ details are separate',
    text: 'Names, addresses and emails need their own permission. Without it, the assistant sees a first name and last initial, and any tracking number. A carrier’s tracking page often shows the town.',
  },
  {
    title: 'Changes are small',
    text: 'The most an app can change is a draft product, an order on hold, your “reviewed” marker or a ShipStation sync. None of them ships goods or moves money, but an order it adds does take its items out of stock.',
  },
  {
    title: 'Your assistant asks you first',
    text: 'Claude and ChatGPT ask before they change something, unless you told them not to. RebelShops can’t see whether they did, so orders stay on hold and products stay drafts until you say so in your admin.',
  },
  { title: 'What it can never do', text: NEVER },
  {
    title: 'Disconnecting is immediate',
    text: 'Open **Security** in your admin and choose **Disconnect**. The app’s next request is refused.',
  },
  {
    title: 'Connections end after 90 days',
    text: 'After that the app has to ask again, and you approve it again.',
  },
  {
    title: 'What you ask for leaves RebelShops',
    text: 'Answers go to the company that runs your assistant, such as Anthropic or OpenAI, and are kept under their terms. We can’t call them back.',
  },
  {
    title: 'We keep a short record',
    text: 'Which tool ran, when, what it touched and whether it worked. Not what you asked or what it returned. Deleted after 90 days.',
  },
  {
    title: 'Assistants make mistakes',
    text: 'Check before you act on an answer. Anything it adds comes with a link, so you can look at it in your admin.',
  },
];

/** What our own page says when an app cannot connect, in its own words. */
const COULD_NOT_CONNECT: readonly Entry[] = ['expired', 'refused', 'temporarily_unavailable', 'slow_down', 'server_error']
  .flatMap((code) => appError(code) ?? [])
  .map(({ title, body }) => ({ title, text: body }));

/**
 * `/docs/troubleshooting`, by the words the merchant sees.
 *
 * Assistants often reword what we send, so each title is the part that survives. A test checks that every
 * one of ours is still something the server says.
 */
export const FIXES: readonly Entry[] = [
  {
    title: 'Needs authentication',
    text: 'You’re signed out, disconnected, or the 90 days are up. Connect again from your assistant and sign in.',
  },
  {
    title: 'This connection has ended',
    text: 'It was disconnected, or its 90 days are up. Connect again from your assistant.',
  },
  {
    title: 'Permission needed',
    text: 'The message names something you haven’t allowed this app to do. Connect RebelShops again from your assistant, and tick it when RebelShops asks what the app may do.',
  },
  {
    title: 'This connection has several stores',
    text: 'Say which store you mean, by name.',
  },
  {
    title: 'That store is not part of this connection',
    text: 'You didn’t tick that store when you connected, or its name is spelled differently. To add it, connect again and tick it.',
  },
  {
    title: 'Too many requests',
    text: 'The assistant asked for too much at once. Wait for the time in the message, then ask again.',
  },
  {
    title: 'Nothing was changed',
    text: 'There’s an hourly limit on changes, so a mistake can’t repeat itself for long. Wait for the time in the message, or make the change in your admin.',
  },
  {
    title: 'That request was not understood',
    text: 'The assistant sent something RebelShops couldn’t read. Ask again in simpler words, one thing at a time.',
  },
  {
    title: 'Something went wrong at RebelShops',
    text: 'That one is our fault. If you were adding something, look in your admin first, because it may have been added. Then try again.',
  },
  {
    title: 'RebelShops could not answer',
    text: 'We’re briefly unavailable. You’re still connected. Try again in a minute.',
  },
  {
    title: 'ShipStation is not connected',
    text: 'Connect ShipStation in your admin under **Integrations**, then ask again.',
  },
  {
    title: 'ShipStation refused the connection',
    text: 'ShipStation no longer accepts the key you saved. Put in a new one in your admin under **Integrations**, then sync again.',
  },
  ...COULD_NOT_CONNECT,
  {
    title: 'Add custom connector is missing',
    text: 'On Claude Team and Enterprise, an owner has to add RebelShops first. After that, you connect with your own account.',
  },
  {
    title: 'Add custom MCP server is missing',
    text: 'Your ChatGPT plan or workspace doesn’t allow custom servers. Ask whoever manages your workspace.',
  },
  {
    title: 'Items sold at a stall are back on sale',
    text: 'ShipStation isn’t told about an order that has nothing to send, so its count stays high and the next sync copies it. Lower the count in ShipStation too. The order in your admin lists what to lower before you mark it as finished.',
  },
  {
    title: 'The assistant made up an answer',
    text: 'Ask it to “check RebelShops”. In ChatGPT, type **@** and pick RebelShops first.',
  },
];
