/** What a merchant may set a coupon to. */

import { AdminApiError } from '@/lib/api/AdminApiError';

/** Amounts that must be a number no smaller than zero when they are set at all. */
const AMOUNTS = {
  discount_value: 'The discount',
  minimum_order_amount: 'The minimum order',
  maximum_discount_amount: 'The largest discount',
} as const;

/** Counts that must also be whole. */
const COUNTS = { usage_limit: 'The usage limit', usage_limit_per_customer: 'The limit per customer' } as const;

/**
 * Refuse values that would charge a shopper more, give more than the whole order away, or switch a limit off.
 *
 * @param coupon - The coupon as it would be stored, so an edit of one field is judged with the others.
 * @throws AdminApiError 400 naming the first thing wrong.
 */
export function checkCouponValues(coupon: Record<string, unknown>): void {
  const { discount_type: type } = coupon;
  if (type !== 'percentage' && type !== 'fixed_amount') {
    throw new AdminApiError('discount_type must be "percentage" or "fixed_amount"', 400);
  }
  for (const [field, label] of Object.entries({ ...AMOUNTS, ...COUNTS })) {
    const value = coupon[field];
    if (value == null && field !== 'discount_value') continue;
    const number = typeof value === 'string' && !value.trim() ? NaN : Number(value);
    if (!Number.isFinite(number) || number < 0) throw new AdminApiError(`${label} must be zero or more.`, 400);
    if (field in COUNTS && !Number.isInteger(number)) {
      throw new AdminApiError(`${label} must be a whole number.`, 400);
    }
  }
  if (type === 'percentage' && Number(coupon.discount_value) > 100) {
    throw new AdminApiError('A percentage discount cannot be more than 100.', 400);
  }
}
