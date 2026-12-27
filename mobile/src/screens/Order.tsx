import { IconAlertTriangle, IconCheck, IconCopy, IconExternalLink, IconMail, IconPhone, IconTruck } from '@tabler/icons-react';
import { type ReactElement, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { cents, money, when } from '../lib/format';
import { buzz, copy, openPage } from '../lib/native';
import type { OrderDetail, Store } from '../lib/types';
import { useResource } from '../lib/useResource';
import { BackBar, Loaded, Scroll, Thumb } from '../ui';

const SHIPSTATION = 'https://ship.shipstation.com/orders';

/** "ups" and "stamps_com" are carrier codes, not names. */
function carrierName(code: string | null): string {
  if (!code) return 'Shipped';
  const known: Record<string, string> = { ups: 'UPS', usps: 'USPS', stamps_com: 'USPS', fedex: 'FedEx', dhl_express: 'DHL Express' };
  return known[code.toLowerCase()] ?? code;
}

/** One order, and the one thing to do about it next. */
export function Order({ id, store, refresh, synced, onBack, onChanged }: {
  id: string;
  store: Store;
  refresh: number;
  /** Whether this store sends its orders to ShipStation. */
  synced: boolean;
  onBack: () => void;
  /** Something changed that other screens show. */
  onChanged: () => void;
}): ReactElement {
  const order = useResource<OrderDetail>(`order:${store.id}:${id}`, () => api('GET', `/api/admin/orders/${id}`), refresh);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [justSent, setJustSent] = useState(false);
  const [copied, setCopied] = useState(false);

  const act = async (action: 'push' | 'release'): Promise<void> => {
    setBusy(true);
    setProblem(null);
    try {
      await api('POST', `/api/admin/orders/${id}/${action}`);
      buzz.success();
      setJustSent(true);
    } catch (error) {
      buzz.failure();
      setProblem(error instanceof ApiError ? error.message : 'Something went wrong. Try again.');
    }
    await order.reload();
    setBusy(false);
    onChanged();
    // A released order is sent just after the server answers, so look again.
    if (action === 'release') setTimeout(onChanged, 4000);
  };

  const data = order.data;
  const info = data?.order;
  const cancelled = info?.status === 'cancelled';
  const shipped = info?.status === 'shipped' || info?.status === 'completed';
  const stuck = info !== undefined && !shipped && info.not_in_shipstation && !info.is_held;
  const sent = info?.shipstation_shipment_id != null;

  return (
    <div className="screen pushed">
      <BackBar title={info?.order_number ?? 'Order'} onBack={onBack} />
      <Scroll onRefresh={order.reload} className="pad">
        <Loaded from={order} rows={6}>
          {({ order: o, items, profit }) => {
            const refunded = cents(o.refunded_amount);
            const line = (label: string, value: number): ReactElement | null =>
              value ? <div><span>{label}</span><span>{money(value, store.currency)}</span></div> : null;
            const name = `${o.customer_first_name} ${o.customer_last_name}`.trim();
            const between = sent ? 'In ShipStation' : o.is_held ? 'On hold' : stuck ? 'Not in ShipStation' : synced && !shipped ? 'Sending' : null;
            const steps = ['Paid', ...(between ? [between] : []), 'Shipped'];
            const reached = shipped ? steps.length : sent ? 2 : 1;
            return (
              <div className="stack" style={{ padding: '4px 4px 0' }}>
                <div>
                  <div className="big num">{money(cents(o.total_amount), store.currency)}</div>
                  <p className="plain" style={{ marginTop: 4 }}>Paid {when(o.created_at)}</p>
                </div>

                {cancelled ? (
                  <p className="notice bad-note strong">This order was cancelled.</p>
                ) : (
                  <ol className="steps">
                    {steps.map((step, index) => (
                      <li key={step} className={index < reached ? 'done' : ''}><i />{step}{index < reached ? <span className="sr"> (done)</span> : null}</li>
                    ))}
                  </ol>
                )}

                {o.is_held ? (
                  <div className="notice">
                    <IconAlertTriangle size={24} aria-hidden="true" />
                    <div className="grow"><strong className="strong">Check this before it ships</strong><span>{o.fulfillment_hold_reason}</span></div>
                  </div>
                ) : stuck ? (
                  <div className="notice">
                    <IconAlertTriangle size={24} aria-hidden="true" />
                    <div className="grow">
                      <strong className="strong">ShipStation doesn’t have this order</strong>
                      <span>{o.fulfillment_sync_error ?? 'It hasn’t arrived there yet.'} Send it now so you can buy the label.</span>
                    </div>
                  </div>
                ) : justSent && sent && !shipped ? (
                  <div className="notice good-note" role="status">
                    <IconCheck size={24} aria-hidden="true" />
                    <div className="grow"><strong className="strong">Sent to ShipStation</strong><span>It’s in your orders there, ready for a label.</span></div>
                  </div>
                ) : null}
                {problem ? <p className="notice bad-note" role="alert">{problem}</p> : null}

                {o.tracking_number ? (
                  <section className="parcel">
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <IconTruck size={26} aria-hidden="true" />
                      <div>
                        <div className="strong">{carrierName(o.carrier)}</div>
                        {o.shipped_at ? <div className="small plain">Shipped {when(o.shipped_at)}</div> : null}
                      </div>
                    </div>
                    <div className="mono selectable" style={{ fontSize: 16, color: 'var(--ink)', overflowWrap: 'anywhere' }}>{o.tracking_number}</div>
                    <div className={o.tracking_url ? 'pair' : ''}>
                      <button type="button" className="btn outline short"
                        onClick={() => void copy(o.tracking_number ?? '').then(() => { buzz.tap(); setCopied(true); setTimeout(() => setCopied(false), 2000); })}>
                        {copied ? <IconCheck size={19} aria-hidden="true" /> : <IconCopy size={19} aria-hidden="true" />}
                        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
                      </button>
                      {o.tracking_url ? <button type="button" className="btn short" onClick={() => openPage(o.tracking_url ?? '')}>Track</button> : null}
                    </div>
                  </section>
                ) : null}

                <section className="stack" style={{ gap: 12 }} aria-label="Items">
                  {items.map((item) => (
                    <div key={item.id} style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
                      <Thumb src={item.imageUrl} size={60} />
                      <div className="grow">
                        <span className="strong" style={{ lineHeight: 1.25 }}>{item.name}{item.variantTitle && item.variantTitle !== 'Default Title' ? `, ${item.variantTitle}` : ''}</span>
                        <span className="mono truncate">{item.sku}</span>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div className="amount num" style={{ fontSize: 16 }}>{money(cents(item.lineTotal), store.currency)}</div>
                        <div className="small dim">Qty {item.quantity}</div>
                      </div>
                    </div>
                  ))}
                </section>

                <div>
                  <section style={{ display: 'flex', gap: 10, padding: '16px 0', borderTop: '1px solid var(--line)' }} aria-label="Customer">
                    <div className="grow selectable">
                      <span className="strong">{name}</span>
                      <span className="plain" style={{ fontSize: 15 }}>
                        {o.shipping_address_line1}{o.shipping_address_line2 ? `, ${o.shipping_address_line2}` : ''}<br />
                        {o.shipping_city}, {o.shipping_state} {o.shipping_postal_code}
                      </span>
                    </div>
                    <a className="icon-btn filled" href={`mailto:${o.customer_email}?subject=${encodeURIComponent(`Your ${store.name} order ${o.order_number}`)}`} aria-label={`Email ${name}`} style={{ color: 'inherit' }}><IconMail size={21} /></a>
                    {o.customer_phone ? <a className="icon-btn filled" href={`tel:${o.customer_phone}`} aria-label={`Call ${name}`} style={{ color: 'inherit' }}><IconPhone size={21} /></a> : null}
                  </section>
                  <section className="sums num" aria-label="Totals">
                    {line('Discount', -cents(o.discount_amount))}
                    {line('Shipping', cents(o.shipping_amount))}
                    {line('Tax', cents(o.tax_amount))}
                    {line('Refunded', -refunded)}
                    {/* A missing cost would make the profit look better than it is, and a refund is not counted in it. */}
                    {!profit.partial && !refunded && !cancelled ? (
                      <div className="good strong"><span>Profit after product cost</span><span>{money(cents(profit.grossProfit), store.currency)}</span></div>
                    ) : null}
                  </section>
                </div>
              </div>
            );
          }}
        </Loaded>
      </Scroll>
      {info && !shipped && !cancelled && (info.is_held || stuck || sent) ? (
        <div className="foot">
          {info.is_held || stuck ? (
            <button type="button" className="btn" disabled={busy} onClick={() => void act(info.is_held ? 'release' : 'push')}>
              {busy ? <span className="spinner" /> : null}
              {info.is_held ? 'Release and send to ShipStation' : busy ? 'Sending' : 'Send to ShipStation'}
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => openPage(SHIPSTATION)}><IconExternalLink size={20} aria-hidden="true" />Open ShipStation</button>
              <span className="small dim">Buy the label there. Tracking comes back here.</span>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
