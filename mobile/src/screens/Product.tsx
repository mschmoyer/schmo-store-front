import { IconChevronLeft, IconChevronRight, IconEye, IconMinus, IconPlus } from '@tabler/icons-react';
import { type ReactElement, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { money, stockWord } from '../lib/format';
import { buzz, openPage } from '../lib/native';
import type { ProductDetail, Store, Variant } from '../lib/types';
import { useResource } from '../lib/useResource';
import { Loaded, Scroll, Sheet, Thumb, Toggle } from '../ui';

/** Reasons the server records, by which way the count moved. A stock count can go either way. */
const REASONS: { value: string; label: string; way: 'up' | 'down' | 'either' }[] = [
  { value: 'po_receipt', label: 'Received', way: 'up' },
  { value: 'return_to_stock', label: 'Customer return', way: 'up' },
  { value: 'damage', label: 'Damaged', way: 'down' },
  { value: 'shrinkage', label: 'Missing', way: 'down' },
  { value: 'cycle_count', label: 'Stock count', way: 'either' },
];

/** Changes one count, and says why. */
function AdjustStock({ product, variant, synced, onClose, onSaved }: {
  product: ProductDetail;
  variant: Variant;
  /** Whether ShipStation keeps this store's stock. */
  synced: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}): ReactElement {
  const [text, setText] = useState(String(variant.stock));
  const [picked, setPicked] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const next = text === '' ? variant.stock : Number(text);
  const change = next - variant.stock;
  const fitting = REASONS.filter((reason) => reason.way === 'either' || (change >= 0 ? 'up' : 'down') === reason.way);
  // A reason that no longer fits, after going from adding to removing, falls back to the first that does.
  const reason = fitting.find((candidate) => candidate.value === picked) ?? fitting[0];
  const needsNote = reason.value === 'shrinkage';
  const set = (value: number): void => { buzz.tap(); setText(String(Math.max(0, value))); };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await api('POST', `/api/admin/inventory/${product.id}/adjust`, {
        variant_id: variant.id,
        reason: reason.value,
        // Units moved, not the new total, so a sale made meanwhile is not undone.
        ...(reason.value === 'cycle_count' ? { counted: next } : { delta: change }),
        ...(needsNote ? { note } : {}),
      });
      buzz.success();
      onSaved(`${variant.title ?? product.name}: ${change > 0 ? 'added' : 'removed'} ${Math.abs(change)}`);
    } catch (caught) {
      buzz.failure();
      setError(caught instanceof ApiError ? caught.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <Sheet title="Adjust stock" onClose={onClose}>
      <p className="plain" style={{ fontSize: 15 }}>{product.name}{variant.title ? `, ${variant.title}` : ''}</p>
      <div className="stepper">
        <button type="button" aria-label="One fewer" disabled={next <= 0} onClick={() => set(next - 1)}><IconMinus size={28} /></button>
        <div style={{ textAlign: 'center' }}>
          <input className="num" inputMode="numeric" aria-label="In stock" value={text}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setText(event.target.value.replace(/\D/g, '').slice(0, 6))} />
          <div className={`state ${change > 0 ? 'good' : change < 0 ? 'bad' : 'plain'}`} style={{ fontSize: 15 }} aria-live="polite">
            {change === 0 ? 'No change' : `${change > 0 ? '+' : '−'}${Math.abs(change)} from ${variant.stock}`}
          </div>
        </div>
        <button type="button" aria-label="One more" onClick={() => set(next + 1)}><IconPlus size={28} /></button>
      </div>
      <h3 id="why" style={{ margin: '14px 0 8px', fontSize: 16, fontWeight: 600 }}>What happened?</h3>
      <div className="reasons" role="radiogroup" aria-labelledby="why">
        {fitting.map((candidate) => (
          <button type="button" role="radio" key={candidate.value} className="reason" aria-checked={candidate === reason} onClick={() => setPicked(candidate.value)}>
            {candidate.label}
          </button>
        ))}
      </div>
      {needsNote ? (
        <label style={{ marginTop: 14 }}>
          <span className="small plain">What do you think happened?</span>
          <input className="field" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
        </label>
      ) : null}
      {synced ? <p className="small dim" style={{ marginTop: 14 }}>ShipStation keeps this store’s stock, so its next sync replaces this count. Change it there too.</p> : null}
      {error ? <p className="notice bad-note" role="alert" style={{ marginTop: 14 }}>{error}</p> : null}
      <button type="button" className="btn" style={{ marginTop: 20, flex: 'none' }} disabled={busy || change === 0 || (needsNote && !note.trim())} onClick={() => void save()}>
        {busy ? <span className="spinner" /> : null}
        Save {next.toLocaleString('en-US')} in stock
      </button>
    </Sheet>
  );
}

/** One product: how much is left, how fast it sells, and whether shoppers can buy it. */
export function Product({ id, store, refresh, synced, onBack, onChanged, say }: {
  id: string;
  store: Store;
  refresh: number;
  synced: boolean;
  onBack: () => void;
  onChanged: () => void;
  say: (message: string) => void;
}): ReactElement {
  const product = useResource<ProductDetail>(`product:${store.id}:${id}`, () => api('GET', `/api/mobile/products/${id}`), refresh);
  const [adjusting, setAdjusting] = useState<string | null>(null);
  const data = product.data;
  const tracked = data?.variants.filter((variant) => variant.status !== 'not_tracked') ?? [];
  const single = data?.variants.length === 1 ? tracked[0] : undefined;
  const editing = data?.variants.find((variant) => variant.id === adjusting);

  const setVisible = async (isActive: boolean): Promise<void> => {
    if (!data) return;
    product.set({ ...data, isActive });
    try {
      await api('PATCH', `/api/admin/products/${id}`, { is_active: isActive });
      onChanged();
    } catch (error) {
      product.set(data);
      buzz.failure();
      say(error instanceof ApiError ? error.message : 'That didn’t save. Try again.');
    }
  };

  return (
    <div className="screen pushed">
      <Scroll onRefresh={product.reload}>
        <div className="hero">
          <Thumb src={data?.imageUrl ?? null} alt={data?.name ?? ''} />
          <button type="button" className="icon-btn float" style={{ left: 14 }} onClick={onBack} aria-label="Back"><IconChevronLeft size={25} /></button>
          {data?.isActive ? (
            <button type="button" className="float strong" style={{ right: 14, padding: '0 16px', display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}
              onClick={() => openPage(`${store.url}/product/${data.slug || data.id}`)}>
              <IconEye size={19} aria-hidden="true" />View in store
            </button>
          ) : null}
        </div>
        <div style={{ padding: '20px 20px 28px' }}>
          <Loaded from={product} rows={4}>
            {(p) => (
              <div className="stack">
                <div>
                  <h1 style={{ fontSize: 26, lineHeight: 1.12 }}>{p.name}</h1>
                  <span className="mono selectable">{p.sku}</span>
                </div>
                <div className="num" style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
                  <span className="display" style={{ fontSize: 26 }}>{money(p.priceCents, store.currency)}</span>
                  {p.basePriceCents > p.priceCents ? <s className="dim">{money(p.basePriceCents, store.currency)}</s> : null}
                </div>
                <dl className="trio-stats num">
                  <div><dt>{p.status === 'not_tracked' ? 'Not tracked' : stockWord(p.status).word}</dt><dd className={stockWord(p.status).tone}>{p.status === 'not_tracked' ? '–' : p.stock.toLocaleString('en-US')}</dd></div>
                  <div><dt>{single ? 'Low at' : 'Options'}</dt><dd>{single ? single.lowAt : p.variants.length > 1 ? p.variants.length : '–'}</dd></div>
                  <div><dt>Sold, 30 days</dt><dd>{p.soldLast30Days.toLocaleString('en-US')}</dd></div>
                </dl>
                {p.variants.length > 1 ? (
                  <section>
                    <div className="section-head"><h2>Stock by option</h2></div>
                    {p.variants.map((variant) => {
                      const { word, tone } = stockWord(variant.status);
                      return (
                        <button type="button" className="row" key={variant.id} disabled={variant.status === 'not_tracked'} onClick={() => setAdjusting(variant.id)}
                          aria-label={`${variant.title ?? variant.sku ?? 'Option'}, ${variant.stock} ${word}. Adjust stock`}>
                          <span className="grow"><span className="strong truncate">{variant.title ?? variant.sku}</span><span className="small dim">Low at {variant.lowAt}</span></span>
                          <span className={`end ${tone}`} style={{ gap: 0 }}><span className="display num" style={{ fontSize: 20 }}>{variant.stock}</span><span className="state">{word}</span></span>
                          <IconChevronRight size={18} color="#8a8e96" aria-hidden="true" />
                        </button>
                      );
                    })}
                  </section>
                ) : null}
                <Toggle label="Show in store" hint={p.isActive ? 'Shoppers can find it' : 'Hidden from shoppers'} on={p.isActive} onChange={(on) => void setVisible(on)} />
              </div>
            )}
          </Loaded>
        </div>
      </Scroll>
      {single ? <div className="foot"><button type="button" className="btn" onClick={() => setAdjusting(single.id)}>Adjust stock</button></div> : null}
      {data && editing ? (
        <AdjustStock key={editing.id} product={data} variant={editing} synced={synced} onClose={() => setAdjusting(null)}
          onSaved={(message) => { setAdjusting(null); say(message); void product.reload(); onChanged(); }} />
      ) : null}
    </div>
  );
}
