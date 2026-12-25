---
name: sales-review
description: Compares a RebelShops store's sales with the period before and explains what changed. Use when the merchant asks how sales are going, how a week or month went, what is selling, or why sales went up or down.
---

# Sales review

Say how this period compares with the last one, and what the difference comes from.

1. Settle the period. If the merchant did not name one, use the last 30 days and say so.
2. Call `get_sales_report` for it. It includes the period before.
3. Call `get_visitor_report` for the same period.
4. If stock could explain a product that stopped selling, call `search_products` for it.

Then write:

- **The answer first:** up or down, and by how much.
- **What changed:** more orders or bigger ones, which products, more visits or more of them buying. Give the numbers behind each point.
- **Worth a look:** searches that found nothing, popular products that are out of stock, a best seller running low.

Keep to what the reports show:

- A cause you cannot see in the numbers is a guess. Call it one.
- With only a few orders, one sale can move everything. Say so instead of finding a trend.
- If the period is not over, do not call it a drop.
- If products have no cost, profit is incomplete. Say that before you quote it.
