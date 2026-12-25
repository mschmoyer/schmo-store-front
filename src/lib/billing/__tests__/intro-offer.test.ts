import {
  DEFAULT_INTRO_COUPON_ID,
  LEGACY_INTRO_COUPON_ID,
  PLATFORM_INTRO_MONTHS,
  PLATFORM_INTRO_TOTAL_CENTS,
  PLATFORM_LIST_AMOUNT_CENTS,
  buildIntroInvoiceSchedule,
  computeIntroEndDate,
  describeIntroOffer,
  describeLegacyIntroOffer,
  formatCents,
  resolveIntroCouponId,
} from '../intro-offer';
import { INTRO_MONTHS, INTRO_TOTAL, MONTHLY_PRICE, TWELVE_MONTH } from '@/components/marketing/data/pricing';

describe('platform intro offer: $1 in total for 3 months, then $19.99/month', () => {
  it('charges $1.00 once, nothing for two months, then the list price', () => {
    expect(buildIntroInvoiceSchedule(6).map((invoice) => invoice.amountDue)).toEqual([
      100, 0, 0, 1999, 1999, 1999,
    ]);
  });

  it('charges what the pricing page advertises', () => {
    expect(PLATFORM_INTRO_TOTAL_CENTS).toBe(INTRO_TOTAL * 100);
    expect(PLATFORM_INTRO_MONTHS).toBe(INTRO_MONTHS);
    expect(formatCents(PLATFORM_LIST_AMOUNT_CENTS)).toBe(`$${MONTHLY_PRICE}`);

    const year = buildIntroInvoiceSchedule(12).reduce((sum, invoice) => sum + invoice.amountDue, 0);
    expect(formatCents(year)).toBe(`$${TWELVE_MONTH.rebelTotal}`);
  });

  it('ends the intro window three months after the start date', () => {
    const start = new Date(Date.UTC(2026, 0, 15, 12, 0, 0));
    expect(computeIntroEndDate(start).toISOString()).toBe('2026-04-15T12:00:00.000Z');
  });

  it.each([
    [{ listAmountCents: 100, introTotalCents: 1999, introMonths: 3 }, /cannot exceed/i],
    [{ listAmountCents: 19.99, introTotalCents: 1, introMonths: 3 }, /integer cents/i],
  ])('rejects an offer that cannot be charged: %j', (spec, message) => {
    expect(() => buildIntroInvoiceSchedule(3, spec)).toThrow(message);
  });

  it('describes the offer without the UI doing arithmetic', () => {
    const summary = describeIntroOffer();
    expect(summary.headline).toBe('$1.00 in total for 3 months, then $19.99 a month');
    expect(summary.finePrint).toContain('$1.00 today and nothing more until month 4');
    expect(describeLegacyIntroOffer()).toBe('$1.00 a month for 3 months, then $19.99 a month');
  });
});

describe('resolveIntroCouponId', () => {
  const before = process.env.STRIPE_INTRO_COUPON_ID;
  afterEach(() => {
    if (before === undefined) delete process.env.STRIPE_INTRO_COUPON_ID;
    else process.env.STRIPE_INTRO_COUPON_ID = before;
  });

  it.each([
    ['', DEFAULT_INTRO_COUPON_ID],
    ['my-coupon', 'my-coupon'],
    // Honouring this pin would refuse every new subscription.
    [LEGACY_INTRO_COUPON_ID, DEFAULT_INTRO_COUPON_ID],
  ])('reads %p as %p', (configured, expected) => {
    process.env.STRIPE_INTRO_COUPON_ID = configured;
    expect(resolveIntroCouponId()).toBe(expected);
  });
});
