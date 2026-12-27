import { IconAlertTriangle, IconChevronRight, IconCircleCheck, IconShare } from '@tabler/icons-react';
import { type ReactElement, type ReactNode, useState } from 'react';
import { ago, cents, count, money, stockWord } from '../lib/format';
import { share } from '../lib/native';
import type { Home as HomeData, Product } from '../lib/types';
import type { Resource } from '../lib/useResource';
import { Loaded, Scroll, Thumb } from '../ui';

/** A date without a time, read as that day here rather than as midnight in London. */
const weekday = (date: string, style: 'short' | 'long'): string =>
  new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: style });

/** Today's sales and the week behind them. Tapping a day puts it in the headline. */
export function Sales({ home }: { home: HomeData | undefined }): ReactElement {
  const [picked, setPicked] = useState<string | null>(null);
  const days = home?.days ?? [];
  const today = days.at(-1)?.date;
  const shown = days.find((day) => day.date === picked) ?? days.at(-1);
  const isToday = shown?.date === today;
  const most = Math.max(1, ...days.map((day) => day.cents));
  const currency = home?.store.currency;
  const sold = home?.store.ordersToday ?? 0;

  return (
    <>
      <div className="headline" aria-live="polite">
        <span>
          {isToday || !shown ? 'Sales today' : `Sales ${weekday(shown.date, 'long')}`}
          <strong className="num">{shown ? money(shown.cents, currency) : '–'}</strong>
        </span>
        {home && isToday ? <span style={{ paddingBottom: 5 }}>{sold ? count(sold, 'order') : 'No orders yet'}</span> : null}
      </div>
      <div className="bars" role="group" aria-label="Sales each day this week">
        {days.map((day) => (
          <button type="button" key={day.date} aria-pressed={day === shown} onClick={() => setPicked(day.date)}
            aria-label={`${day.date === today ? 'Today' : weekday(day.date, 'long')}, ${money(day.cents, currency)}`}>
            <i style={{ height: Math.max(3, Math.round((day.cents / most) * 64)) }} />
            {day.date === today ? 'Today' : weekday(day.date, 'short')}
          </button>
        ))}
      </div>
    </>
  );
}

const left = (product: Product): string =>
  product.stock <= 0 ? 'Sold out' : product.options > 1 ? `${product.optionsLow + product.optionsOut} of ${product.options} low` : `${product.stock} left`;

/** What needs doing in one store. */
export function Home({ home, header, onOrder, onProduct, onOrders, onProducts }: {
  home: Resource<HomeData>;
  header: ReactNode;
  onOrder: (id: string) => void;
  onProduct: (id: string) => void;
  onOrders: (filter: 'unshipped' | 'not_in_shipstation') => void;
  onProducts: () => void;
}): ReactElement {
  return (
    <>
      {header}
      <Scroll onRefresh={home.reload} className="pad">
        <Loaded from={home}>
          {(data) => (
            <div className="stack overview">
              {data.store.toShip === 0 ? (
                <section className="empty">
                  <IconCircleCheck size={56} stroke={1.5} color="var(--good)" aria-hidden="true" />
                  <h2>{data.lastShippedAt ? 'Everything’s shipped' : 'Ready for your first order'}</h2>
                  <p>{data.lastShippedAt ? `Your last order went out ${ago(data.lastShippedAt)}.` : 'Share your store to get it in front of people.'}</p>
                  <button type="button" className="btn outline" onClick={() => share(data.store.name, data.store.url)}>
                    <IconShare size={20} aria-hidden="true" />
                    Share your store
                  </button>
                </section>
              ) : (
                <section className="panel">
                  <div className="section-head">
                    <h2>{count(data.store.toShip, 'order')} to ship</h2>
                    <button type="button" className="link" onClick={() => onOrders('unshipped')}>See all</button>
                  </div>
                  {data.notInShipStation > 0 ? (
                    <button type="button" className="notice strong" style={{ alignItems: 'center', margin: '4px 0' }} onClick={() => onOrders('not_in_shipstation')}>
                      <IconAlertTriangle size={22} aria-hidden="true" />
                      <span className="grow">
                        {count(data.notInShipStation, 'order')} {data.notInShipStation === 1 ? 'isn’t' : 'aren’t'} in ShipStation
                      </span>
                      <IconChevronRight size={18} aria-hidden="true" />
                    </button>
                  ) : null}
                  {data.orders.map((order) => (
                    <button type="button" className="row" key={order.id} onClick={() => onOrder(order.id)}>
                      <Thumb src={order.imageUrl} size={46} />
                      <span className="grow">
                        <span className="strong truncate">{order.customerName}</span>
                        <span className="small dim">{count(order.itemCount, 'item')}, {ago(order.createdAt)}</span>
                      </span>
                      <span className="amount num">{money(cents(order.totalAmount), data.store.currency)}</span>
                    </button>
                  ))}
                </section>
              )}
              {data.runningLow.length > 0 ? (
                <section className="panel">
                  <div className="section-head">
                    <h2>
                      {[data.outCount ? `${data.outCount} sold out` : '', data.lowCount ? `${data.lowCount} low` : ''].filter(Boolean).join(', ')}
                    </h2>
                    <button type="button" className="link" onClick={onProducts}>Products</button>
                  </div>
                  <div className="trio">
                    {data.runningLow.map((product) => (
                      <button type="button" key={product.id} onClick={() => onProduct(product.id)}>
                        <Thumb src={product.imageUrl} />
                        <span className={`state ${stockWord(product.status).tone}`} style={{ fontSize: 14 }}>{left(product)}</span>
                        <span className="truncate dim">{product.name}</span>
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </Loaded>
      </Scroll>
    </>
  );
}
