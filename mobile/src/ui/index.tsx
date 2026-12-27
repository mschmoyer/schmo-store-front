/** The parts every screen is made of. */

import {
  IconBuildingStore, IconChevronLeft, IconEye, IconHome, IconPackage, IconPhoto, IconSearch, IconSelector,
  IconShoppingCart, IconX,
} from '@tabler/icons-react';
import {
  type ComponentType, type ReactElement, type ReactNode, type TouchEvent, useEffect, useRef, useState,
} from 'react';
import { mediaUrl } from '../lib/api';
import { buzz } from '../lib/native';
import type { Resource } from '../lib/useResource';
import lockup from '../../../public/brand/app-lockup.svg';

export function Brand(): ReactElement {
  return <img className="brand" width={192} height={150} src={lockup} alt="RebelShops" />;
}

/** The R from `public/brand/mark.svg`. */
export function Mark({ size, className, viewBox = '0 0 86 100' }: { size?: number; className?: string; viewBox?: string }): ReactElement {
  return (
    <svg className={className} width={size} height={size} viewBox={viewBox} fill="none" stroke="currentColor" strokeWidth="19.4" aria-hidden="true">
      <path d="M9.7 0V100" />
      <path d="M9.7 9.7H62.3L75.3 22.7V38.3L62.3 51.3H9.7" />
      <path d="M24 61H50L86 100H60Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** A picture that falls back to an icon when there is none or it fails to load. */
export function Thumb({ src, size, alt = '' }: { src: string | null; size?: number; alt?: string }): ReactElement {
  const [broken, setBroken] = useState<string | null>(null);
  const url = mediaUrl(src);
  const style = size ? { width: size, height: size } : undefined;
  return url && broken !== url ? (
    <img className="thumb" src={url} alt={alt} style={style} loading="lazy" onError={() => setBroken(url)} />
  ) : (
    <span className="thumb" style={style}>
      <IconPhoto size={size ? Math.min(24, size / 2) : 40} aria-hidden="true" />
    </span>
  );
}

/** A store's logo, or its initial. */
export function Logo({ name, src, size }: { name: string; src: string | null; size: number }): ReactElement {
  const [broken, setBroken] = useState(false);
  const url = mediaUrl(src);
  return (
    <span className="logo" style={{ width: size, height: size, fontSize: size * 0.5 }} aria-hidden="true">
      {url && !broken ? <img src={url} alt="" onError={() => setBroken(true)} /> : name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Header of a tab: whose store this is, and a way to see it. */
export function TopBar({ name, logoUrl, onSwitch, onView, children }: {
  name: string;
  logoUrl: string | null;
  onSwitch: () => void;
  onView: () => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <header className="top">
      <div className="top-row">
        <button type="button" className="switcher" onClick={onSwitch} aria-label={`Switch store, now ${name}`}>
          <Logo name={name} src={logoUrl} size={34} key={logoUrl} />
          <span className="truncate">{name}</span>
          <IconSelector size={18} aria-hidden="true" />
        </button>
        <button type="button" className="view" onClick={onView}>
          <IconEye size={18} aria-hidden="true" />
          View store
        </button>
      </div>
      {children}
    </header>
  );
}

/** Header of a screen on top of a tab. */
export function BackBar({ title, onBack }: { title: string; onBack: () => void }): ReactElement {
  return (
    <header className="bar">
      <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
        <IconChevronLeft size={26} />
      </button>
      <h1 className="truncate">{title}</h1>
    </header>
  );
}

/** The four places in the app. */
export type Tab = 'home' | 'orders' | 'products' | 'store';

const TABS: { id: Tab; label: string; icon: ComponentType<{ size?: number; stroke?: number }> }[] = [
  { id: 'home', label: 'Home', icon: IconHome },
  { id: 'orders', label: 'Orders', icon: IconShoppingCart },
  { id: 'products', label: 'Products', icon: IconPackage },
  { id: 'store', label: 'Store', icon: IconBuildingStore },
];

/** The tab bar. `toShip` is the number of orders waiting. */
export function TabBar({ tab, toShip, onPick }: { tab: Tab; toShip: number; onPick: (tab: Tab) => void }): ReactElement {
  return (
    <nav className="tabs" aria-label="Main">
      {TABS.map(({ id, label, icon: Icon }) => (
        <button type="button" key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => onPick(id)}>
          <Icon size={25} stroke={tab === id ? 2.3 : 1.7} />
          {label}
          {id === 'orders' && toShip > 0 ? (
            <span className="badge">
              {toShip > 99 ? '99+' : toShip}
              <span className="sr"> to ship</span>
            </span>
          ) : null}
        </button>
      ))}
    </nav>
  );
}

/** Search box for the dark header. Reports what was typed once the typing pauses. */
export function Search({ label, onSearch }: { label: string; onSearch: (text: string) => void }): ReactElement {
  const [text, setText] = useState('');
  const report = useRef(onSearch);
  report.current = onSearch;
  useEffect(() => {
    const timer = setTimeout(() => report.current(text.trim()), text ? 300 : 0);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <form className="search" role="search" onSubmit={(event) => { event.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }}>
      <IconSearch size={20} aria-hidden="true" />
      <input type="search" enterKeyHint="search" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        value={text} onChange={(event) => setText(event.target.value)} placeholder={label} aria-label={label} />
      {text ? (
        <button type="button" onClick={() => setText('')} aria-label="Clear search"><IconX size={18} /></button>
      ) : null}
    </form>
  );
}

/** One-of-several filter. */
export function Chips<T extends string>({ options, value, onPick }: {
  options: { id: T; label: string }[];
  value: T;
  onPick: (id: T) => void;
}): ReactElement {
  return (
    <div className="chips" role="group" aria-label="Filter">
      {options.map((option) => (
        <button type="button" key={option.id} className="chip" aria-pressed={option.id === value} onClick={() => onPick(option.id)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** An on/off row. */
export function Toggle({ label, hint, on, disabled, before, onChange }: {
  label: string;
  hint?: string;
  on: boolean;
  disabled?: boolean;
  before?: ReactNode;
  onChange: (on: boolean) => void;
}): ReactElement {
  return (
    <button type="button" className="row" role="switch" aria-checked={on} disabled={disabled}
      onClick={() => { buzz.tap(); onChange(!on); }}>
      {before}
      <span className="grow">
        <span className="strong">{label}</span>
        {hint ? <span className="small dim">{hint}</span> : null}
      </span>
      <span className="switch"><i /></span>
    </button>
  );
}

/** A panel that slides up. Closes on its veil, on Escape, or when dragged down. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }): ReactElement {
  const panel = useRef<HTMLElement>(null);
  const from = useRef<number | null>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => before?.focus?.();
  }, []);
  const move = (event: TouchEvent): void => {
    if (from.current === null || !panel.current) return;
    panel.current.style.transform = `translateY(${Math.max(0, event.touches[0].clientY - from.current)}px)`;
  };
  const drop = (event: TouchEvent): void => {
    if (from.current === null || !panel.current) return;
    const dragged = event.changedTouches[0].clientY - from.current;
    from.current = null;
    if (dragged > 90) onClose();
    else panel.current.style.transform = '';
  };
  return (
    <>
      <div className="veil" onClick={onClose} aria-hidden="true" />
      <section ref={panel} className="sheet" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        onKeyDown={(event) => { if (event.key === 'Escape') onClose(); }}
        onTouchStart={(event) => { from.current = panel.current && panel.current.scrollTop > 0 ? null : event.touches[0].clientY; }}
        onTouchMove={move} onTouchEnd={drop}>
        <h2>{title}</h2>
        {children}
      </section>
    </>
  );
}

const PULL_AT = 64;

/** A scrolling area. Pulling down from the top runs `onRefresh`. */
export function Scroll({ onRefresh, onEnd, children, className = '' }: {
  onRefresh: () => Promise<unknown>;
  /** Called near the bottom, to load more. */
  onEnd?: () => void;
  children: ReactNode;
  className?: string;
}): ReactElement {
  const box = useRef<HTMLElement>(null);
  const from = useRef<number | null>(null);
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);

  const release = async (): Promise<void> => {
    const far = pull >= PULL_AT;
    from.current = null;
    setPull(0);
    if (!far || busy) return;
    buzz.tap();
    setBusy(true);
    await onRefresh().catch(() => undefined);
    setBusy(false);
  };
  return (
    <main ref={box} className={`scroll ${className}`}
      onScroll={() => {
        const el = box.current;
        if (el && onEnd && el.scrollHeight - el.scrollTop - el.clientHeight < 400) onEnd();
      }}
      onTouchStart={(event) => { from.current = box.current?.scrollTop === 0 ? event.touches[0].clientY : null; }}
      onTouchMove={(event) => {
        if (from.current !== null) setPull(Math.max(0, Math.min(90, (event.touches[0].clientY - from.current) * 0.5)));
      }}
      onTouchEnd={() => void release()} onTouchCancel={() => { from.current = null; setPull(0); }}>
      <div className="pull" style={{ height: busy ? 52 : pull }} role="status">
        {busy ? <><span className="spinner" /><span className="sr">Refreshing</span></>
          : pull > 12 ? <span className="small">{pull >= PULL_AT ? 'Let go to refresh' : 'Pull to refresh'}</span> : null}
      </div>
      {children}
    </main>
  );
}

/** Shows a screen's data, or says why it is not there. */
export function Loaded<T>({ from, rows = 5, children }: {
  from: Resource<T>;
  /** Placeholder rows while the first answer is on its way. */
  rows?: number;
  children: (data: T) => ReactNode;
}): ReactElement {
  if (from.data !== undefined) {
    return (
      <>
        {from.error ? (
          <p className="notice" role="status" style={{ marginBottom: 12 }}>{from.error} This may be out of date.</p>
        ) : null}
        {children(from.data)}
      </>
    );
  }
  if (from.error) {
    return (
      <div className="empty" role="alert">
        <p>{from.error}</p>
        <button type="button" className="btn outline short" onClick={() => void from.reload()}>Try again</button>
      </div>
    );
  }
  return (
    <div className="stack" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => <div key={index} className="skeleton" style={{ height: 56 }} />)}
    </div>
  );
}
