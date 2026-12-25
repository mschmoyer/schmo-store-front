/**
 * How a store is doing: sales, visits, and what is waiting.
 *
 * Every figure comes from the service the dashboard uses. Where a figure covers less than its name suggests,
 * the answer says so, because an assistant repeats a number with more confidence than it deserves.
 */

import * as z from 'zod';
import { toCents } from '@/lib/billing/money';
import { mapGrossProfitRow, periodDelta, type GrossProfitRow } from '@/lib/services/orders';
import {
  readGrossProfit,
  readOrderTotals,
  readRefunds,
  readSalesSeries,
  readTopProducts,
  type OrderTotals,
} from '@/lib/services/salesReports';
import { readBlockedOrders, readStockAlerts, readUnshippedOrders } from '@/lib/services/storeAttention';
import { readSyncStatus } from '@/lib/services/syncStatus';
import { hasRecordedSearches, readMostViewed, readTopSearches, readVisits } from '@/lib/services/visitorReports';
import { money, moneySchema, shopperText, shopperTextSchema } from '../format';
import { ToolError, defineTool, type ToolDefinition } from '../types';
import { clip } from './clip';
import { describeConnection, listProblems } from './sync-words';

/** The database's time zone, which is where the admin draws its days too. */
const TIME_ZONE = 'UTC';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_DAYS = 366;
const DEFAULT_DAYS = 30;
/** Past this, a report goes week by week unless days were asked for. */
const DAILY_BY_DEFAULT = 31;
const MAX_DAILY = 92;
const LISTED = 10;

const count = z.number().int();
const timeZone = z.string().describe('The time zone days are cut in');
const period = z.object({
  from: z.string().describe('Included'),
  to: z.string().describe('Not included: a report for a whole day ends at the next midnight'),
});

/** A change to one decimal. Null when there was nothing before to compare with. */
const change = (now: number, before: number): number | null => {
  const percent = periodDelta(now, before);
  return percent === null ? null : Math.round(percent * 10) / 10;
};

const day = z.iso.date();
const periodInput = {
  days: count.min(1).max(MAX_DAYS).optional().describe(`The last N days, up to now. ${DEFAULT_DAYS} if no dates are given`),
  from: day.optional().describe('First day, as YYYY-MM-DD, in UTC. Instead of days'),
  to: day.optional().describe('Last day, included. Today if left out'),
};

interface Period {
  from: Date;
  to: Date;
}

/**
 * Settle which period was asked for.
 *
 * "The last 30 days" runs back from this moment, as on the dashboard. Dates are whole days, and one that has
 * not finished stops now, so that it is compared with as much time before it.
 */
function resolvePeriod(input: { days?: number; from?: string; to?: string }, now: Date): Period {
  if (!input.from && !input.to) {
    return { from: new Date(now.getTime() - (input.days ?? DEFAULT_DAYS) * DAY_MS), to: now };
  }
  if (input.days) throw new ToolError('Give either `days`, or `from` and `to`, not both.');
  if (!input.from) throw new ToolError('`to` needs a `from`: the first day of the report, as YYYY-MM-DD.');

  const today = now.toISOString().slice(0, 10);
  const from = new Date(`${input.from}T00:00:00Z`);
  const lastDay = new Date(`${input.to ?? today}T00:00:00Z`);
  if (from > now) throw new ToolError(`That has not happened yet. Today is ${today} in UTC.`);
  if (from > lastDay) throw new ToolError('`from` is after `to`. Swap them.');
  const to = new Date(Math.min(lastDay.getTime() + DAY_MS, now.getTime()));
  if (to.getTime() - from.getTime() > MAX_DAYS * DAY_MS) {
    throw new ToolError(`One report covers up to ${MAX_DAYS} days. Ask for a shorter period.`);
  }
  return { from, to };
}

const describePeriod = ({ from, to }: Period): z.infer<typeof period> => ({
  from: from.toISOString(),
  to: to.toISOString(),
});

const salesFigures = z.object({
  from: z.string(),
  orders: count,
  units: count,
  revenue: moneySchema,
  order_total: moneySchema,
});

const getOverview = defineTool({
  name: 'get_store_overview',
  title: 'Store overview',
  description:
    'Shows how the store is doing today and over the last 7 and 30 days, and what needs attention. ' +
    'Revenue is item prices, before order discounts, shipping and tax, as in the dashboard’s revenue tile. ' +
    'Order total is what shoppers were charged, which the dashboard calls booked revenue. Every order that was not ' +
    'cancelled counts, in full, ones entered by hand and partly refunded ones included. Refunding an order in full ' +
    'cancels it, so it does not count. The 7 and 30 days end now. Today ' +
    'starts at midnight UTC. Attention covers orders that are unshipped, late, held or missing from ShipStation, low ' +
    'stock, and trouble with the ShipStation sync. ' +
    'For other dates, profit or a comparison, use get_sales_report. To see the orders themselves, use list_orders.',
  example: 'How is my store doing today?',
  scope: 'reports:read',
  writes: false,
  idempotent: true,
  input: z.object({}),
  output: z.object({
    time_zone: timeZone,
    as_of: z.string(),
    today: salesFigures,
    last_7_days: salesFigures,
    last_30_days: salesFigures,
    needs_attention: z.object({
      unshipped: z.object({ orders: count, order_total: moneySchema, oldest_days: count }),
      late: z.object({
        orders: count.describe('Part of unshipped'),
        order_total: moneySchema,
        after_days: count.describe('An unshipped order is late once it is older than this'),
      }),
      unshipped_with_only_hidden_products: count.describe('Not in the two counts above, and still waiting'),
      held: count.describe('Paid, and stopped until someone releases them in the admin'),
      not_in_shipstation: count.describe('Paid and unshipped, but ShipStation does not have them. None are held'),
      low_stock: count.describe('Products or options at or below their own threshold, but not out'),
      out_of_stock: count,
      lowest_stock: z.array(
        z.object({ product: z.string(), sku: z.string().nullable(), in_stock: count, low_at: count })
      ).describe(`Up to ${LISTED}, lowest first`),
      shipstation: z.object({
        connection: z.string(),
        problems: z.array(z.string()).describe('Empty when nothing is known to be wrong. For more, use get_sync_status'),
      }),
    }),
  }),
  async run({ store, origin }) {
    const now = new Date();
    const midnight = new Date(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
    const sales = async (from: Date): Promise<z.infer<typeof salesFigures>> => {
      const [profit, totals] = await Promise.all([
        readGrossProfit(store.id, { from, to: now }),
        readOrderTotals(store.id, { from, to: now }),
      ]);
      return {
        from: from.toISOString(),
        orders: totals.orders,
        units: Number(profit.units),
        revenue: money(toCents(profit.revenue), store.currency),
        order_total: money(toCents(totals.total), store.currency),
      };
    };
    const [today, week, month, unshipped, blocked, stock, sync] = await Promise.all([
      sales(midnight),
      sales(new Date(now.getTime() - 7 * DAY_MS)),
      sales(new Date(now.getTime() - 30 * DAY_MS)),
      readUnshippedOrders(store.id),
      readBlockedOrders(store.id),
      readStockAlerts(store.id),
      readSyncStatus(store.id),
    ]);

    return {
      data: {
        time_zone: TIME_ZONE,
        as_of: now.toISOString(),
        today,
        last_7_days: week,
        last_30_days: month,
        needs_attention: {
          unshipped: {
            orders: unshipped.unshippedCount,
            order_total: money(toCents(unshipped.unshippedValue), store.currency),
            oldest_days: unshipped.oldestUnshippedDays,
          },
          late: {
            orders: unshipped.ageingCount,
            order_total: money(toCents(unshipped.ageingValue), store.currency),
            after_days: unshipped.ageingThresholdDays,
          },
          unshipped_with_only_hidden_products: unshipped.inactiveUnshippedCount,
          held: blocked.held,
          not_in_shipstation: blocked.notInShipStation,
          low_stock: stock.low,
          out_of_stock: stock.out,
          lowest_stock: stock.items.slice(0, LISTED).map((item) => ({
            product: clip(item.name) ?? '',
            sku: clip(item.sku, 100),
            in_stock: item.stock_quantity,
            low_at: item.low_stock_threshold,
          })),
          shipstation: {
            connection: describeConnection(sync.connection, origin).text,
            problems: listProblems(sync),
          },
        },
      },
    };
  },
});

const comparedMoney = z.object({ now: moneySchema, before: moneySchema, change_percent: z.number().nullable() });
const comparedAverage = z.object({
  now: moneySchema.nullable(),
  before: moneySchema.nullable(),
  change_percent: z.number().nullable(),
});
const comparedCount = z.object({ now: count, before: count, change_percent: z.number().nullable() });
const profitFigures = z.object({
  gross_profit: moneySchema.nullable().describe('Null when no cost is known'),
  covers_percent: count.describe('How much of the revenue has a known cost, and so is in the profit'),
  margin_percent: z.number().nullable().describe('Only when every cost is known'),
});

/** Describe profit with how much of the sales it speaks for. */
function describeProfit(row: GrossProfitRow, currency: string): z.infer<typeof profitFigures> {
  const revenue = toCents(row.revenue);
  // A line without a cost is in neither figure, so together they are the revenue that has one.
  const costed = toCents(row.cogs) + toCents(row.gross_profit);
  const complete = revenue > 0 && costed === revenue;
  return {
    gross_profit: costed > 0 ? money(toCents(row.gross_profit), currency) : null,
    // Rounded down, so that 100 is only ever said of all of it.
    covers_percent: revenue > 0 ? Math.floor((costed / revenue) * 100) : 0,
    margin_percent: complete ? Math.round(mapGrossProfitRow(row).marginPct * 10) / 10 : null,
  };
}

/** Say in words what the profit leaves out. */
function profitNote({ gross_profit, covers_percent, margin_percent }: z.infer<typeof profitFigures>, sold: boolean) {
  if (!sold) return 'Nothing was sold.';
  if (gross_profit === null) return 'No costs are set for what was sold, so profit is not known. Costs are set on each product.';
  if (margin_percent !== null) return null;
  return `Costs are missing for some of what was sold. The profit is for ${covers_percent}% of the revenue, not all of it.`;
}

const averageOrder = ({ orders, total }: OrderTotals): number | null =>
  orders > 0 ? Math.round(toCents(total) / orders) : null;

const getSales = defineTool({
  name: 'get_sales_report',
  title: 'Sales report',
  description:
    'Shows what was sold over any period, compared with the same length of time before it. ' +
    'Give `days`, or `from` and `to`; without either it covers the last 30 days. Up to 366 days, cut in UTC. ' +
    'Revenue is item prices, before order discounts, shipping and tax. Order total is what shoppers were charged, and ' +
    'the average order is worked out from it. Every order that was not cancelled counts, in full, ones entered by ' +
    'hand and partly refunded ones included. A full refund cancels the order, so it does not count. `refunded` is what ' +
    'was given back through Stripe, in part or in full, on orders placed in the period. Do not subtract it: full ' +
    'refunds are already left out. ' +
    'Profit is revenue less product cost, only for sales whose cost is known: quote it with `covers_percent`. ' +
    'It leaves out discounts, payment fees and shipping. Top products are ranked by units. A period of up to 31 days is ' +
    'split by day, a longer one by week.',
  example: 'How did November compare with October?',
  scope: 'reports:read',
  writes: false,
  idempotent: true,
  input: z.object({
    ...periodInput,
    split_by: z.enum(['day', 'week']).optional().describe(`How to split the period. By day, up to ${MAX_DAILY} days`),
  }),
  output: z.object({
    time_zone: timeZone,
    period,
    compared_with: period.describe('The time just before, equally long'),
    revenue: comparedMoney,
    orders: comparedCount,
    units: comparedCount,
    order_total: comparedMoney,
    average_order: comparedAverage.describe('Null for a period without orders'),
    refunded: z.object({
      amount: moneySchema.describe('Given back so far on orders placed in the period, cancelled ones included'),
      orders: count.describe('How many orders that is'),
    }),
    profit: z.object({
      now: profitFigures,
      before: profitFigures,
      note: z.string().nullable().describe('What the profit leaves out. Say this with the figure'),
    }),
    top_products: z.array(
      z.object({
        product: z.string(),
        sku: z.string(),
        units: count,
        revenue: moneySchema,
        gross_profit: moneySchema.nullable().describe('Null unless the cost of every unit is known'),
        hidden: z.boolean().describe('Not on the storefront now'),
      })
    ).describe(`The best ${LISTED}, by units`),
    split_by: z.enum(['day', 'week']),
    series: z.array(
      z.object({ from: z.string().describe('First day of the step'), orders: count, units: count, revenue: moneySchema })
    ).describe('Weeks start on Monday. The first and last steps can be shorter than the others'),
  }),
  async run({ store: { id, currency } }, input) {
    const now = resolvePeriod(input, new Date());
    const length = now.to.getTime() - now.from.getTime();
    const before = { from: new Date(now.from.getTime() - length), to: now.from };
    const splitBy = input.split_by ?? (length <= DAILY_BY_DEFAULT * DAY_MS ? 'day' : 'week');
    if (splitBy === 'day' && length > MAX_DAILY * DAY_MS) {
      throw new ToolError(`A report can be split by day for up to ${MAX_DAILY} days. Use weeks, or a shorter period.`);
    }

    const [sales, salesBefore, totals, totalsBefore, refunds, top, series] = await Promise.all([
      readGrossProfit(id, now),
      readGrossProfit(id, before),
      readOrderTotals(id, now),
      readOrderTotals(id, before),
      readRefunds(id, now),
      readTopProducts(id, { ...now, activeOnly: false, limit: LISTED }),
      readSalesSeries(id, now, splitBy),
    ]);
    const compareMoney = (current: number, prior: number) => ({
      now: money(current, currency),
      before: money(prior, currency),
      change_percent: change(current, prior),
    });
    const compareCount = (current: number, prior: number) => ({
      now: current,
      before: prior,
      change_percent: change(current, prior),
    });
    const profit = describeProfit(sales, currency);
    const [average, averageBefore] = [averageOrder(totals), averageOrder(totalsBefore)];

    return {
      data: {
        time_zone: TIME_ZONE,
        period: describePeriod(now),
        compared_with: describePeriod(before),
        revenue: compareMoney(toCents(sales.revenue), toCents(salesBefore.revenue)),
        orders: compareCount(totals.orders, totalsBefore.orders),
        units: compareCount(Number(sales.units), Number(salesBefore.units)),
        order_total: compareMoney(toCents(totals.total), toCents(totalsBefore.total)),
        average_order: {
          now: average === null ? null : money(average, currency),
          before: averageBefore === null ? null : money(averageBefore, currency),
          change_percent: average === null || averageBefore === null ? null : change(average, averageBefore),
        },
        refunded: { amount: money(toCents(refunds.amount), currency), orders: refunds.orders },
        profit: {
          now: profit,
          before: describeProfit(salesBefore, currency),
          note: profitNote(profit, Number(sales.units) > 0),
        },
        top_products: top.map((row) => ({
          product: clip(row.name) ?? '',
          sku: clip(row.sku, 100) ?? '',
          units: Number(row.sales_count),
          revenue: money(toCents(row.revenue), currency),
          gross_profit:
            row.gross_profit !== null && toCents(row.costed_revenue) === toCents(row.revenue)
              ? money(toCents(row.gross_profit), currency)
              : null,
          hidden: !row.is_active,
        })),
        split_by: splitBy,
        series: series.map(({ revenue, ...step }) => ({ ...step, revenue: money(toCents(revenue), currency) })),
      },
    };
  },
});

const getVisitors = defineTool({
  name: 'get_visitor_report',
  title: 'Visitor report',
  description:
    'Shows how many people visited the storefront, which products they looked at, and what they searched for. ' +
    'Give `days`, or `from` and `to`; without either it covers the last 30 days. Up to 366 days, cut in UTC. ' +
    'It counts storefront pages opened in a browser. Shoppers whose browser asks not to be tracked are left out, as ' +
    'are known crawlers and the merchant’s own visits, so the true number is higher. A visitor is one browser: the ' +
    'same person on a phone and a laptop is two. A visit is one browser tab’s session. ' +
    'The dashboard counts visitors another way, so its number differs. ' +
    'Check `searches.recorded` before saying anything about searches: when it is false, nobody was counting. ' +
    'Nothing ties a visit to an order, so there is no conversion rate here and one cannot be worked out.',
  example: 'What are people looking at in my store this week?',
  scope: 'reports:read',
  writes: false,
  idempotent: true,
  input: z.object(periodInput),
  output: z.object({
    time_zone: timeZone,
    period,
    visits: count,
    unique_visitors: count,
    product_views: count,
    most_viewed: z.array(
      z.object({
        product: z.string(),
        sku: z.string(),
        views: count,
        unique_visitors: count,
        hidden: z.boolean().describe('Not on the storefront now'),
      })
    ).describe(`Up to ${LISTED}`),
    searches: z.object({
      recorded: z.boolean(),
      note: z.string().nullable(),
      most_common: z.array(
        z.object({ search: shopperTextSchema, times: count, average_results: z.number() })
      ),
      found_nothing: z.array(z.object({ search: shopperTextSchema, times: count })),
    }),
  }),
  async run({ store: { id } }, input) {
    const asked = resolvePeriod(input, new Date());
    const [visits, viewed, recorded, common, fruitless] = await Promise.all([
      readVisits(id, asked),
      readMostViewed(id, asked, LISTED),
      hasRecordedSearches(id),
      readTopSearches(id, asked, false),
      readTopSearches(id, asked, true),
    ]);
    return {
      data: {
        time_zone: TIME_ZONE,
        period: describePeriod(asked),
        ...visits,
        most_viewed: viewed.map(({ name, sku, is_active, views, unique_visitors }) => ({
          product: clip(name) ?? '',
          sku: clip(sku, 100) ?? '',
          views,
          unique_visitors,
          hidden: !is_active,
        })),
        searches: {
          recorded,
          note: recorded
            ? null
            : 'RebelShops is not recording searches on this storefront, so it is not known what shoppers searched for. This does not mean that nobody searched.',
          most_common: common.map((row) => ({
            search: shopperText(row.search_query, 100),
            times: Number(row.search_count),
            average_results: Math.round(Number(row.avg_results ?? 0) * 10) / 10,
          })),
          found_nothing: fruitless.map((row) => ({
            search: shopperText(row.search_query, 100),
            times: Number(row.search_count),
          })),
        },
      },
    };
  },
});

/** Reports. None of them changes anything. */
export const reportTools: readonly ToolDefinition[] = [getOverview, getSales, getVisitors];
