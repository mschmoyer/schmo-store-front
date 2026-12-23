/**
 * Everything in the privacy policy and terms that only the owner can decide.
 *
 * `/privacy` and `/terms` state in prose only what the code does. Anything that is a business or
 * legal choice lives here: while `value` is null the page shows `prompt` in brackets, wears a draft
 * banner, and is kept out of search engines and the sitemap. Fill a value in and the prompt goes.
 *
 * Do not fill one in by guessing. A policy is a promise, and nobody here can make it but the owner.
 */
export interface OwnerDecision {
  /** What the owner has to supply. Rendered in brackets until they do. */
  prompt: string;
  /** The published wording. `null` is undecided; an empty string means "decided: say nothing". */
  value: string | null;
}

/**
 * Declare an undecided item.
 *
 * @param prompt - What the owner has to supply.
 * @returns The decision, with no value yet.
 */
const undecided = (prompt: string): OwnerDecision => ({ prompt, value: null });

export const LEGAL_DECISIONS = {
  effectiveDate: undecided('Effective date'),
  legalName: undecided('Legal name of the business or person operating RebelShops'),
  postalAddress: undecided('Postal address'),
  contactEmail: undecided('Contact email for privacy and legal questions'),
  changeNotice: undecided('How changes are announced, and how much notice is given'),

  emailProvider: undecided(
    'If security emails are switched on, name the provider and what it receives. Otherwise leave this line out'
  ),
  saleOfData: undecided('Whether personal information is ever sold, or shared for advertising'),
  accountRetention: undecided('How long merchant account records are kept after an account closes'),
  orderRetention: undecided('How long orders, and checkouts that were never paid for, are kept'),
  measurementRetention: undecided('How long store visit records are kept'),
  securityRetention: undecided('How long sign-in and security records are kept'),
  requestHandling: undecided(
    'How someone asks for a copy, a correction or deletion, how you check who they are, and how soon you reply'
  ),
  regionalRights: undecided('Rights that apply by location, such as under GDPR or US state privacy laws'),
  internationalTransfers: undecided(
    'Where the database is hosted, and how transfers from other countries are handled'
  ),
  children: undecided('Minimum age, and what happens to information about children'),

  eligibility: undecided('Who may open an account, including minimum age and supported countries'),
  shopperTerms: undecided('Whether these terms also cover shoppers, and what applies to them'),
  subscriptionTax: undecided('Whether the prices above include tax'),
  refunds: {
    prompt: 'Refund policy for subscription payments',
    value: 'Refunds of subscription payments are by request. Contact us to ask for one.',
  },
  afterCancellation: undecided('What happens to a store’s data after it goes offline, and when'),
  merchantDuties: undecided('What merchants are responsible for toward their own customers'),
  acceptableUse: undecided('What may not be sold or done on RebelShops'),
  contentRights: undecided('Who owns store content, and what RebelShops may do with it'),
  suspension: undecided('When an account may be suspended or closed, and with what notice'),
  liability: undecided('Warranty and liability terms'),
  governingLaw: undecided('Governing law, and how disputes are settled'),
} satisfies Record<string, OwnerDecision>;

/** The name of one owner decision. */
export type LegalDecisionKey = keyof typeof LEGAL_DECISIONS;

/**
 * Whether the legal pages are still a draft.
 *
 * One flag for both pages: they share the operator's details, and publishing one finished page that
 * links to an unfinished other is still publishing an unfinished one.
 *
 * @param decisions - The decisions to check.
 * @returns `true` while any decision is undecided.
 */
export function isLegalDraft(
  decisions: Readonly<Record<string, OwnerDecision>> = LEGAL_DECISIONS
): boolean {
  return Object.values(decisions).some((decision) => decision.value === null);
}

/**
 * Whether the legal pages and their links may be shown.
 *
 * A draft is readable while developing and missing from a production build, so merging it cannot
 * publish bracketed prompts.
 *
 * @param draft - Whether the pages are a draft.
 * @param env - The build's `NODE_ENV`, which is inlined for client components.
 * @returns `true` when they may be shown.
 */
export function showLegalPages(
  draft: boolean = isLegalDraft(),
  env: string | undefined = process.env.NODE_ENV
): boolean {
  return !draft || env !== 'production';
}
