/**
 * The RebelShops intro offer, expressed as pure integer arithmetic.
 *
 * This module has no dependencies (no Stripe, no database) so the money model can be unit tested
 * directly and so both the server and any server-rendered page can quote the same numbers.
 *
 * ## The offer
 *
 * "$1 for the first 3 months, then $19.99/month."
 *
 * It is $1 in total, not $1 a month. In Stripe: **one recurring price of $19.99**, **a Coupon taking
 * 100% off that plan for 3 months**, and **a one-time $1 line** on the first invoice. See
 * `docs/payments.md` for why.
 *
 * All amounts are integers in the smallest currency unit (cents). Floating point never touches a
 * money value in this file.
 */

/** Currency for the platform plan. Stripe expects a lowercase ISO-4217 code. */
export const PLATFORM_CURRENCY = 'usd';

/** Recurring list price after the intro window: $19.99/month. */
export const PLATFORM_LIST_AMOUNT_CENTS = 1999;

/** What the whole intro window costs, charged once at checkout: $1.00. */
export const PLATFORM_INTRO_TOTAL_CENTS = 100;

/** Number of monthly invoices the intro coupon applies to. */
export const PLATFORM_INTRO_MONTHS = 3;

/** Default id of the Stripe Coupon implementing the intro offer. Override with `STRIPE_INTRO_COUPON_ID`. */
export const DEFAULT_INTRO_COUPON_ID = 'rebelshops-intro-1usd-total';

/**
 * The coupon sold until 3.29.0, which charged $1 on each of three invoices. Stripe coupons cannot be
 * edited, so it is retired rather than changed, and merchants still on it must be described truthfully.
 */
export const LEGACY_INTRO_COUPON_ID = 'rebelshops-intro-3mo';

/** What {@link LEGACY_INTRO_COUPON_ID} charges on each of its invoices, in cents. */
export const LEGACY_INTRO_MONTHLY_CENTS = 100;

/**
 * The intro coupon id this deployment uses.
 *
 * An environment still pinned to the retired coupon gets the default: honouring the pin would refuse
 * every new subscription.
 *
 * @returns The configured coupon id, or the default.
 */
export function resolveIntroCouponId(): string {
  const configured = process.env.STRIPE_INTRO_COUPON_ID?.trim();
  return configured && configured !== LEGACY_INTRO_COUPON_ID ? configured : DEFAULT_INTRO_COUPON_ID;
}

/** A single invoice in the modelled billing timeline. */
export interface IntroInvoice {
  /** 1-based invoice number: 1 is the charge taken at checkout. */
  readonly month: number;
  /** Undiscounted amount for the period, in cents. */
  readonly listAmount: number;
  /** One-time intro charge on this invoice, in cents. Only ever on the first. */
  readonly introChargeAmount: number;
  /** Discount applied to this invoice, in cents. */
  readonly discountAmount: number;
  /** What the customer is actually charged, in cents. */
  readonly amountDue: number;
  /** Whether this invoice falls inside the intro window. */
  readonly isIntro: boolean;
}

/** Inputs for {@link buildIntroInvoiceSchedule}. */
export interface IntroOfferSpec {
  /** Undiscounted recurring amount in cents. */
  readonly listAmountCents: number;
  /** What the whole intro window costs, in cents. */
  readonly introTotalCents: number;
  /** How many invoices the intro coupon covers. */
  readonly introMonths: number;
}

/** The default RebelShops plan spec. */
export const PLATFORM_INTRO_OFFER: IntroOfferSpec = {
  listAmountCents: PLATFORM_LIST_AMOUNT_CENTS,
  introTotalCents: PLATFORM_INTRO_TOTAL_CENTS,
  introMonths: PLATFORM_INTRO_MONTHS,
};

/**
 * Refuse an offer that is not whole cents or costs more than a month at list price.
 *
 * @param spec - The offer definition.
 * @throws Error when the amounts cannot be charged as described.
 */
function assertValidOffer({ listAmountCents, introTotalCents }: IntroOfferSpec): void {
  if (!Number.isInteger(listAmountCents) || !Number.isInteger(introTotalCents)) {
    throw new Error('Intro offer amounts must be integer cents');
  }
  if (listAmountCents <= 0) {
    throw new Error('List amount must be greater than zero');
  }
  if (introTotalCents < 0) {
    throw new Error('Intro total cannot be negative');
  }
  if (introTotalCents > listAmountCents) {
    throw new Error('Intro total cannot exceed the list amount');
  }
}

/**
 * Build the invoice-by-invoice billing timeline for the offer.
 *
 * @param months - How many invoices to project. Defaults to two months past the intro window.
 * @param spec - The offer definition.
 * @returns One {@link IntroInvoice} per month, in order.
 */
export function buildIntroInvoiceSchedule(
  months = PLATFORM_INTRO_MONTHS + 2,
  spec: IntroOfferSpec = PLATFORM_INTRO_OFFER
): IntroInvoice[] {
  assertValidOffer(spec);
  const schedule: IntroInvoice[] = [];

  for (let month = 1; month <= months; month += 1) {
    const isIntro = month <= spec.introMonths;
    const discountAmount = isIntro ? spec.listAmountCents : 0;
    const introChargeAmount = month === 1 ? spec.introTotalCents : 0;

    schedule.push({
      month,
      listAmount: spec.listAmountCents,
      introChargeAmount,
      discountAmount,
      amountDue: spec.listAmountCents + introChargeAmount - discountAmount,
      isIntro,
    });
  }

  return schedule;
}

/**
 * The date the intro discount stops applying, given when the subscription started.
 *
 * @param startedAt - Subscription start date.
 * @param introMonths - Length of the intro window in months.
 * @returns The first date at which the list price applies.
 */
export function computeIntroEndDate(
  startedAt: Date,
  introMonths: number = PLATFORM_INTRO_MONTHS
): Date {
  const end = new Date(startedAt.getTime());
  end.setUTCMonth(end.getUTCMonth() + introMonths);
  return end;
}

/**
 * Format an integer cent amount as a currency string.
 *
 * @param cents - Amount in the smallest currency unit.
 * @param currency - ISO-4217 currency code.
 * @returns A localized currency string such as `$19.99`.
 */
export function formatCents(cents: number, currency: string = PLATFORM_CURRENCY): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

/** Human-readable summary of the offer, safe to render anywhere. */
export interface IntroOfferSummary {
  readonly introTotal: string;
  readonly listPrice: string;
  readonly introMonths: number;
  readonly headline: string;
  readonly finePrint: string;
}

/**
 * Describe the offer in copy the UI can render without doing any math of its own.
 *
 * @param spec - The offer definition.
 * @param currency - ISO-4217 currency code.
 * @returns A {@link IntroOfferSummary}.
 */
export function describeIntroOffer(
  spec: IntroOfferSpec = PLATFORM_INTRO_OFFER,
  currency: string = PLATFORM_CURRENCY
): IntroOfferSummary {
  const introTotal = formatCents(spec.introTotalCents, currency);
  const listPrice = formatCents(spec.listAmountCents, currency);

  return {
    introTotal,
    listPrice,
    introMonths: spec.introMonths,
    headline: `${introTotal} in total for ${spec.introMonths} months, then ${listPrice} a month`,
    finePrint:
      `You are charged ${introTotal} today and nothing more until month ${spec.introMonths + 1}, ` +
      `when the price becomes ${listPrice} a month. Cancel any time.`,
  };
}

/**
 * Describe the retired offer to a merchant who is still on it.
 *
 * @returns The offer sentence.
 */
export function describeLegacyIntroOffer(): string {
  return (
    `${formatCents(LEGACY_INTRO_MONTHLY_CENTS)} a month for ${PLATFORM_INTRO_MONTHS} months, ` +
    `then ${formatCents(PLATFORM_LIST_AMOUNT_CENTS)} a month`
  );
}
