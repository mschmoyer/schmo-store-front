/** Remembered view settings: what is restored, what wins over it, and whose it is. */

import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

import { useCouponsParams } from '@/app/platform/coupons/useCouponsParams';
import { useCatalogParams } from '@/components/admin/catalog/useCatalogParams';
import { useInventoryParams } from '@/components/admin/inventory/useInventoryParams';
import { useCustomerParams } from '@/components/platform/customers/useCustomerParams';
import { ViewScopeProvider } from '@/contexts/ViewScopeContext';
import { viewSettingsKey } from '@/lib/viewSettings';

import { useStoredFlag, useStoredSetting } from '../useStoredSetting';

/* A one-tab browser: an address and a history. `rerender` stands in for the router's own update. */
let mockHistory: string[] = [''];
let rerender: () => void = () => undefined;
jest.mock('next/navigation', () => {
  const query = (url: string) => url.split('?')[1] ?? '';
  const router = {
    push: (url: string) => void mockHistory.push(query(url)),
    replace: (url: string) => void mockHistory.splice(-1, 1, query(url)),
  };
  /* The same object until the address changes, as Next gives. */
  let last = { text: '', value: new URLSearchParams() };
  return {
    useRouter: () => router,
    usePathname: () => '/screen',
    useSearchParams: () => {
      const text = mockHistory[mockHistory.length - 1];
      if (last.text !== text) last = { text, value: new URLSearchParams(text) };
      return last.value;
    },
  };
});
const address = () => new URLSearchParams(mockHistory[mockHistory.length - 1]);

beforeEach(() => window.localStorage.clear());
afterEach(() => {
  jest.restoreAllMocks();
});

function open<T>(hook: () => T, query = '', scope = 'u1:s1') {
  mockHistory = [query];
  const view = renderHook(hook, {
    wrapper: ({ children }) => <ViewScopeProvider scope={scope}>{children}</ViewScopeProvider>,
  });
  rerender = () => view.rerender();
  rerender();
  return view;
}
const change = (run: () => void) => {
  act(run);
  rerender();
};
const store = (page: string, value: unknown, scope = 'u1:s1') =>
  window.localStorage.setItem(viewSettingsKey(scope, page), typeof value === 'string' ? value : JSON.stringify(value));
const stored = (page: string) => JSON.parse(window.localStorage.getItem(viewSettingsKey('u1:s1', page)) ?? 'null');

describe('Products', () => {
  it('starts on active products, and says so in the address', () => {
    const { result } = open(useCatalogParams);
    expect(result.current.params).toMatchObject({ view: 'active', limit: 25 });
    expect(address().get('view')).toBe('active');
    expect(stored('products')).toBeNull();
  });

  it('remembers All, the filters, sort and page size', () => {
    const { result } = open(useCatalogParams);
    change(() => result.current.setView('all'));
    change(() => result.current.update({ vendor: 'Acme', limit: 50 }));
    change(() => result.current.toggleSort('price'));

    const next = open(useCatalogParams);
    expect(next.result.current.params).toMatchObject({ view: 'all', vendor: 'Acme', limit: 50, sortBy: 'price' });
  });

  it('does not remember the search or the page number', () => {
    const { result } = open(useCatalogParams);
    change(() => result.current.update({ search: 'ada@example.test' }));
    change(() => result.current.update({ page: 3 }));
    expect(stored('products')).toBeNull();
    change(() => result.current.update({ limit: 50 }));
    expect(stored('products')).toEqual({ view: 'active', limit: '50' });
  });

  it('lets a link win without storing it', () => {
    store('products', { view: 'draft', limit: '50' });
    const { result } = open(useCatalogParams, 'view=out_of_stock');
    expect(result.current.params).toMatchObject({ view: 'out_of_stock', limit: 25 });
    expect(stored('products')).toEqual({ view: 'draft', limit: '50' });
  });

  it('reads an old link with no view as every product', () => {
    store('products', { view: 'draft' });
    expect(open(useCatalogParams, 'search=tee').result.current.params.view).toBe('all');
  });

  it('keeps All when Back returns to it', () => {
    const { result } = open(useCatalogParams);
    change(() => result.current.setView('all'));
    change(() => result.current.setView('draft'));
    act(() => void mockHistory.pop());
    rerender();
    expect(result.current.params.view).toBe('all');
  });

  it('carries a parameter it does not own', () => {
    open(useCatalogParams, 'import=1');
    expect(address().get('import')).toBe('1');
  });

  it.each(['{not json', '[]', '"x"', 'null', { view: 7 }, { view: 'toString' }, { view: 'gone' }])(
    'survives %j in storage',
    (value) => {
      store('products', value);
      expect(['active', 'all']).toContain(open(useCatalogParams).result.current.params.view);
    }
  );

  it('works when storage is blocked', () => {
    jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
    const { result } = open(useCatalogParams);
    change(() => result.current.setView('draft'));
    expect(result.current.params.view).toBe('draft');
  });

  it('keeps users and stores apart', () => {
    store('products', { view: 'draft' });
    expect(open(useCatalogParams, '', 'u1:s2').result.current.params.view).toBe('active');
    expect(open(useCatalogParams, '', 'u2:s1').result.current.params.view).toBe('active');
    expect(open(useCatalogParams, '', 'u1:s1').result.current.params.view).toBe('draft');
  });
});

it('Inventory remembers its view, filters and page size', () => {
  const { result } = open(useInventoryParams);
  expect(result.current.params.view).toBe('all');
  expect(new URLSearchParams(result.current.apiQuery).get('is_active')).toBe('true');
  change(() => result.current.update({ view: 'low', supplier_id: 'sup', is_active: 'all', limit: 100 }));
  const again = open(useInventoryParams).result;
  expect(again.current.params).toMatchObject({ supplierId: 'sup', isActive: 'all', limit: 100 });
  expect(new URLSearchParams(again.current.apiQuery).has('is_active')).toBe(false);
  change(() => again.current.clearFilters());
  expect(again.current.params).toMatchObject({ supplierId: '', isActive: 'all' });
});

it('Inventory cards open their view through the lenses they were counted with', () => {
  const { result } = open(useInventoryParams, 'location_id=loc&is_active=all');
  const { searchParams } = new URL(result.current.viewHref('oversold'), 'http://test');
  expect(Object.fromEntries(searchParams)).toEqual({
    view: 'oversold', state: 'oversold', is_active: 'all', location_id: 'loc'
  });
});

it('the merchant list remembers its filter and sort, not whom was searched for', () => {
  const { result } = open(useCustomerParams);
  change(() => result.current.update({ q: 'ada@example.test' }));
  change(() => result.current.update({ sort: 'name', pageSize: 50 }));
  expect(stored('customers')).toEqual({ filter: 'all', sort: 'name', pageSize: '50' });
});

it('platform coupons names its tab in the address', () => {
  open(useCouponsParams);
  expect(address().get('tab')).toBe('coupons');
});

describe('useStoredSetting', () => {
  const status = (explicit?: 'all') => () =>
    useStoredSetting<'all' | 'unshipped' | 'shipped'>({
      page: 'orders', name: 'status', fallback: 'unshipped', allowed: ['all', 'unshipped', 'shipped'], explicit,
    });

  it('falls back, remembers, and lets a link win without storing it', () => {
    const { result } = open(status());
    expect(result.current[0]).toBe('unshipped');
    act(() => result.current[1]('shipped'));
    expect(open(status()).result.current[0]).toBe('shipped');
    expect(open(status('all')).result.current[0]).toBe('all');
    expect(stored('orders')).toEqual({ status: 'shipped' });
  });

  it('ignores a value no longer offered', () => {
    store('orders', { status: 'constructor' });
    expect(open(status()).result.current[0]).toBe('unshipped');
  });

  it('keeps the settings of one screen together', () => {
    const { result } = open(() => ({ status: status()(), flag: useStoredFlag('orders', 'compact', true) }));
    act(() => result.current.flag[1](false));
    act(() => result.current.status[1]('all'));
    expect(stored('orders')).toEqual({ compact: 'false', status: 'all' });
    expect(open(() => useStoredFlag('orders', 'compact', true)).result.current[0]).toBe(false);
  });

  it('stores nothing outside a provider, and renders on a server', () => {
    const { result } = renderHook(status());
    act(() => result.current[1]('shipped'));
    expect(window.localStorage).toHaveLength(0);
    function Screen() {
      return <p>{status()()[0]}</p>;
    }
    expect(renderToString(<Screen />)).toBe('<p>unshipped</p>');
  });
});
