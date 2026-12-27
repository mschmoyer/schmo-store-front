/** Money, dates and stock, in words. */

import type { OrderRow, StockStatus } from './types';

/** Format integer cents. */
export function money(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
}

/** Read the decimal dollars older admin routes send. */
export function cents(value: string | number | null | undefined): number {
  return Math.round(Number(value ?? 0) * 100);
}

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** Whole days between a date and today. */
function daysAgo(date: Date): number {
  return Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
}

const day = (date: Date): string =>
  date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }),
  });

/** How long ago, short enough for a list: "2 hours ago", "yesterday", "Dec 23". */
export function ago(iso: string): string {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const days = daysAgo(date);
  if (days === 0) return `${Math.floor(minutes / 60)} hour${minutes < 120 ? '' : 's'} ago`;
  if (days === 1) return 'yesterday';
  return days < 7 ? `${days} days ago` : day(date);
}

/** A point in time for a sentence: "today at 2:14 PM", "Dec 23 at 9:05 AM". */
export function when(iso: string): string {
  const date = new Date(iso);
  const days = daysAgo(date);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `${days === 0 ? 'today' : days === 1 ? 'yesterday' : day(date)} at ${time}`;
}

/** `1 order`, `2 orders`. */
export function count(n: number, noun: string): string {
  return `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`;
}

/** Colour role for a state. Each has a text colour and a soft background in `styles.css`. */
export type Tone = 'good' | 'warn' | 'bad' | 'plain';

/** Say how a product's stock stands. */
export function stockWord(status: StockStatus): { word: string; tone: Tone } {
  switch (status) {
    case 'out_of_stock':
      return { word: 'Sold out', tone: 'bad' };
    case 'low_stock':
      return { word: 'Low', tone: 'warn' };
    case 'in_stock':
      return { word: 'In stock', tone: 'good' };
    default:
      return { word: 'Not tracked', tone: 'plain' };
  }
}

/** Say where an order stands, problems first. */
export function orderWord(order: Pick<OrderRow, 'status' | 'notInShipStation' | 'holdReason'>): { word: string; tone: Tone } {
  if (order.holdReason) return { word: 'On hold', tone: 'warn' };
  if (order.notInShipStation) return { word: 'Not sent', tone: 'warn' };
  if (order.status === 'cancelled') return { word: 'Cancelled', tone: 'bad' };
  if (order.status === 'shipped' || order.status === 'completed') return { word: 'Shipped', tone: 'good' };
  return { word: 'To ship', tone: 'plain' };
}
