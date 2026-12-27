import { type ReactElement, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { ago, cents, count, money, orderWord } from '../lib/format';
import type { OrderPage } from '../lib/types';
import { usePages } from '../lib/usePages';
import { Chips, Loaded, Scroll, Search, Thumb, TopBar } from '../ui';
import type { TabProps } from '../App';

export type OrderFilter = 'unshipped' | 'not_in_shipstation' | 'fulfilled' | '';

const FILTERS: { id: OrderFilter; label: string }[] = [
  { id: 'unshipped', label: 'To ship' },
  { id: 'not_in_shipstation', label: 'Not sent' },
  { id: 'fulfilled', label: 'Shipped' },
  { id: '', label: 'All' },
];

const EMPTY: Record<OrderFilter, string> = {
  unshipped: 'Nothing to ship. New orders land here.',
  not_in_shipstation: 'Every paid order reached ShipStation.',
  fulfilled: 'No orders have shipped yet.',
  '': 'No orders yet.',
};

/** The order list. */
export function Orders({ store, refresh, onSwitch, onView, onOpen, filter, onFilter, say }: TabProps & {
  onOpen: (id: string) => void;
  filter: OrderFilter;
  onFilter: (filter: OrderFilter) => void;
}): ReactElement {
  const [search, setSearch] = useState('');
  const list = usePages<OrderPage>(
    `orders:${store.id}:${filter}:${search}`,
    (page) => api('GET', `/api/admin/orders?limit=25&page=${page}&status=${filter}&search=${encodeURIComponent(search)}`),
    (page) => page.pagination.hasNext,
    refresh
  );

  const pull = async (): Promise<void> => {
    try {
      // Asks ShipStation what has shipped, as Refresh does on the web.
      await api('POST', '/api/admin/sync/shipments');
    } catch (error) {
      // Not being connected (400) is the merchant's choice, and is shown on the Store tab.
      if (!(error instanceof ApiError && error.status === 400)) say('Couldn’t check ShipStation for tracking.');
    }
    await list.reload();
  };

  return (
    <>
      <TopBar name={store.name} logoUrl={store.logoUrl} onSwitch={onSwitch} onView={onView}>
        <Search label="Name, order or tracking number" onSearch={setSearch} />
        <Chips options={FILTERS} value={filter} onPick={onFilter} />
      </TopBar>
      <Scroll onRefresh={pull} onEnd={list.more} className="pad" key={`${filter}:${search}`}>
        <Loaded from={list} rows={7}>
          {(pages) => {
            const orders = pages.flatMap((page) => page.orders);
            const { pagination, summary } = pages[0];
            if (orders.length === 0) return <p className="empty">{search ? 'No orders match that.' : EMPTY[filter]}</p>;
            return (
              <>
                <p className="list-note num">
                  {count(pagination.total, 'order')}
                  {filter === 'unshipped' && !search ? `, ${money(cents(summary.unshippedValue), store.currency)}` : ''}
                </p>
                {orders.map((order) => {
                  const { word, tone } = orderWord(order);
                  return (
                    <button type="button" className="row" key={order.id} onClick={() => onOpen(order.id)}>
                      <Thumb src={order.imageUrl} size={52} />
                      <span className="grow">
                        <span className="strong truncate" style={{ fontSize: 17 }}>{order.customerName}</span>
                        <span className="small dim truncate">{order.orderNumber}, {ago(order.createdAt)}</span>
                      </span>
                      <span className="end">
                        <span className="amount num">{money(cents(order.totalAmount), store.currency)}</span>
                        <span className={`state ${tone}`}>{word}</span>
                      </span>
                    </button>
                  );
                })}
                {list.loadingMore ? <p className="empty"><span className="spinner" /></p> : null}
              </>
            );
          }}
        </Loaded>
      </Scroll>
    </>
  );
}
