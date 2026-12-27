import { type ReactElement, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { money, stockWord } from '../lib/format';
import type { Product, ProductPage } from '../lib/types';
import { usePages } from '../lib/usePages';
import { Chips, Loaded, Scroll, Search, Thumb, TopBar } from '../ui';
import type { TabProps } from '../App';

type StockFilter = 'all' | 'low' | 'out';

/** A total hides a size that has run out, so say how many options are short. */
function shortOptions(product: Product): string | null {
  if (product.options < 2) return null;
  const parts = [product.optionsOut ? `${product.optionsOut} sold out` : '', product.optionsLow ? `${product.optionsLow} low` : ''];
  const short = parts.filter(Boolean).join(', ');
  return short ? `${short} of ${product.options} options` : null;
}

/** Stock at a glance: sold out first, then low, then the rest. */
export function Products({ store, refresh, onSwitch, onView, onOpen, say }: TabProps & { onOpen: (id: string) => void }): ReactElement {
  const [filter, setFilter] = useState<StockFilter>('all');
  const [search, setSearch] = useState('');
  const list = usePages<ProductPage>(
    `products:${store.id}:${filter}:${search}`,
    (page) => api('GET', `/api/mobile/products?stock=${filter}&page=${page}&search=${encodeURIComponent(search)}`),
    (page) => page.hasNext,
    refresh
  );
  const counts = list.data?.[0].counts;

  const pull = async (): Promise<void> => {
    try {
      await api('POST', '/api/admin/sync/inventory');
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 400)) say('Couldn’t check ShipStation for stock.');
    }
    await list.reload();
  };

  return (
    <>
      <TopBar name={store.name} logoUrl={store.logoUrl} onSwitch={onSwitch} onView={onView}>
        <Search label="Name or SKU" onSearch={setSearch} />
        <Chips value={filter} onPick={setFilter}
          options={[
            { id: 'all', label: 'All' },
            { id: 'low', label: counts ? `Low ${counts.low}` : 'Low' },
            { id: 'out', label: counts ? `Sold out ${counts.out}` : 'Sold out' },
          ]} />
      </TopBar>
      <Scroll onRefresh={pull} onEnd={list.more} className="pad" key={`${filter}:${search}`}>
        <Loaded from={list} rows={7}>
          {(pages) => {
            const products = pages.flatMap((page) => page.products);
            if (products.length === 0) {
              return (
                <p className="empty">
                  {search ? 'No products match that.' : filter === 'low' ? 'Nothing is running low.' : filter === 'out' ? 'Nothing is sold out.' : 'No products on sale yet.'}
                </p>
              );
            }
            return (
              <div style={{ marginTop: -12 }}>
                {products.map((product) => {
                  const { word, tone } = stockWord(product.status);
                  const short = shortOptions(product);
                  return (
                    <button type="button" className="row" key={product.id} onClick={() => onOpen(product.id)} style={{ gap: 14 }}>
                      <Thumb src={product.imageUrl} size={58} />
                      <span className="grow">
                        <span className="strong truncate">{product.name}</span>
                        {short ? <span className={`small truncate ${tone}`}>{short}</span> : <span className="plain num" style={{ fontSize: 15 }}>{money(product.priceCents, store.currency)}</span>}
                      </span>
                      <span className={`end ${tone}`} style={{ gap: 0 }}>
                        {product.status === 'not_tracked' ? null : <span className="display num" style={{ fontSize: 22, lineHeight: 1.1 }}>{product.stock.toLocaleString('en-US')}</span>}
                        <span className="state">{word}</span>
                      </span>
                    </button>
                  );
                })}
                {list.loadingMore ? <p className="empty"><span className="spinner" /></p> : null}
              </div>
            );
          }}
        </Loaded>
      </Scroll>
    </>
  );
}
