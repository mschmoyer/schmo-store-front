/**
 * The two emails a shopper gets: order received, and order shipped.
 *
 * They go out in the merchant's name, so they state only what the order records. No delivery dates,
 * returns or warranty wording: the merchant never agreed to any.
 */

import { formatMoney } from '@/lib/billing/money';

/** Which email. */
export type OrderEmailType = 'confirmation' | 'shipped';

/** Everything either email says. Money is in cents. */
export interface OrderEmailContent {
  storeName: string;
  storeUrl: string;
  orderNumber: string;
  currency: string;
  items: ReadonlyArray<{
    name: string;
    /** Which variant, for example `Size: L, Color: Black`. */
    variant?: string | null;
    quantity: number;
    totalCents: number;
  }>;
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  shippingMethod: string | null;
  address: readonly string[];
  /** `pickup` is collected in person and `none` has nothing to send, so neither says where it is going. */
  delivery: 'ship' | 'pickup' | 'none';
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  /** Whether replies reach the merchant. */
  canReply: boolean;
}

/** A finished message body. */
export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/**
 * Escape text for HTML.
 *
 * @param value - Merchant- or shopper-supplied text.
 * @returns Safe markup.
 */
const escape = (value: string): string => value.replace(/[&<>"']/g, (char) => ESCAPES[char]);

const CARRIERS: ReadonlyArray<{ match: RegExp; name: string; url: string }> = [
  { match: /usps|stamps_com|endicia/i, name: 'USPS', url: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=' },
  { match: /\bups\b|^ups_/i, name: 'UPS', url: 'https://www.ups.com/track?tracknum=' },
  { match: /fedex/i, name: 'FedEx', url: 'https://www.fedex.com/fedextrack/?trknbr=' },
];

/**
 * Turn what ShipStation recorded into something a shopper recognises.
 *
 * @param carrier - Carrier code or name.
 * @param trackingNumber - Tracking number, if any.
 * @param trackingUrl - ShipStation's own link, which wins when it is a web address.
 * @returns A display name and link. Internal codes we cannot name are dropped, not shown.
 */
export function describeTracking(
  carrier: string | null,
  trackingNumber: string | null,
  trackingUrl: string | null
): { carrier: string | null; trackingUrl: string | null } {
  const known = CARRIERS.find((entry) => carrier !== null && entry.match.test(carrier));
  const given = trackingUrl && /^https?:\/\//i.test(trackingUrl) ? trackingUrl : null;
  return {
    carrier: known?.name ?? (carrier && !/[_-]/.test(carrier) ? carrier : null),
    trackingUrl: given ?? (known && trackingNumber ? known.url + encodeURIComponent(trackingNumber) : null),
  };
}

/**
 * Render one email.
 *
 * @param type - Which email.
 * @param order - What to say.
 * @returns Subject, plain text and HTML.
 */
export function renderOrderEmail(type: OrderEmailType, order: OrderEmailContent): RenderedEmail {
  const money = (cents: number) => formatMoney(cents, order.currency);
  const shipped = type === 'shipped';
  const heading = shipped ? 'Your order has shipped' : 'Thanks for your order';
  const intro = shipped
    ? `${order.storeName} has shipped order ${order.orderNumber}.`
    : `${order.storeName} has received order ${order.orderNumber}.`;
  const outro = order.canReply
    ? `Questions about your order? Reply to this email to reach ${order.storeName}.`
    : null;

  const tracking = shipped
    ? [
        order.carrier && `Carrier: ${order.carrier}`,
        order.trackingNumber && `Tracking number: ${order.trackingNumber}`,
      ].filter((line): line is string => Boolean(line))
    : [];

  const totals: Array<[string, string]> = shipped
    ? []
    : [
        ['Subtotal', money(order.subtotalCents)],
        ...(order.discountCents > 0 ? [['Discount', `-${money(order.discountCents)}`] as [string, string]] : []),
        ...(order.delivery === 'ship'
          ? [[order.shippingMethod ?? 'Shipping', order.shippingCents > 0 ? money(order.shippingCents) : 'Free'] as [string, string]]
          : []),
        ...(order.taxCents > 0 ? [['Tax', money(order.taxCents)] as [string, string]] : []),
        ['Total', money(order.totalCents)],
      ];
  const destination: readonly [string, readonly string[]] | null =
    order.delivery === 'ship'
      ? ['Shipping to', order.address]
      : order.delivery === 'pickup'
        ? ['Pickup', [`You are collecting this order from ${order.storeName}.`]]
        : null;
  const itemAmount = (cents: number) => (shipped ? '' : money(cents));
  const itemName = (item: OrderEmailContent['items'][number]) =>
    item.variant ? `${item.name} (${item.variant})` : item.name;

  const text = [
    heading,
    '',
    intro,
    ...(tracking.length > 0 ? ['', ...tracking] : []),
    ...(shipped && order.trackingUrl ? [`Track it: ${order.trackingUrl}`] : []),
    '',
    ...order.items.map((item) =>
      `${item.quantity} x ${itemName(item)}${shipped ? '' : ` - ${itemAmount(item.totalCents)}`}`
    ),
    ...(totals.length > 0 ? ['', ...totals.map(([label, value]) => `${label}: ${value}`)] : []),
    ...(destination ? ['', `${destination[0]}:`, ...destination[1]] : []),
    '',
    ...(outro ? [outro] : []),
    order.storeUrl,
  ].join('\n');

  const row = (left: string, right: string, style = '') =>
    `<tr><td style="padding:6px 0;${style}">${escape(left)}</td>` +
    `<td align="right" style="padding:6px 0;white-space:nowrap;${style}">${escape(right)}</td></tr>`;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(heading)}</title></head>
<body style="margin:0;background:#f4f4f5;color:#18181b;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px"><tr><td style="padding:32px 28px">
<p style="margin:0 0 20px;font-weight:bold"><a href="${escape(order.storeUrl)}" style="color:#18181b;text-decoration:none">${escape(order.storeName)}</a></p>
<h1 style="margin:0 0 8px;font-size:24px;line-height:1.25">${escape(heading)}</h1>
<p style="margin:0 0 20px">${escape(intro)}</p>
${tracking.length > 0 ? `<p style="margin:0 0 16px">${tracking.map(escape).join('<br>')}</p>` : ''}
${shipped && order.trackingUrl ? `<p style="margin:0 0 24px"><a href="${escape(order.trackingUrl)}" style="display:inline-block;padding:12px 20px;background:#18181b;color:#ffffff;text-decoration:none;border-radius:6px">Track your package</a></p>` : ''}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4e4e7">
${order.items.map((item) => row(`${item.quantity} × ${itemName(item)}`, itemAmount(item.totalCents))).join('\n')}
</table>
${totals.length > 0 ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #e4e4e7">
${totals.map(([label, value], index) => row(label, value, index === totals.length - 1 ? 'font-weight:bold' : 'color:#52525b')).join('\n')}
</table>` : ''}
${destination ? `<p style="margin:20px 0 0"><strong>${destination[0]}</strong><br>${destination[1].map(escape).join('<br>')}</p>` : ''}
${outro ? `<p style="margin:20px 0 0;color:#52525b">${escape(outro)}</p>` : ''}
</td></tr></table></td></tr></table></body></html>`;

  return {
    subject: shipped
      ? `${order.storeName}: order ${order.orderNumber} has shipped`
      : `${order.storeName}: order ${order.orderNumber} received`,
    text,
    html,
  };
}
