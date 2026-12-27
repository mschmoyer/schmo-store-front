---
name: morning-check
description: Checks what needs attention in a RebelShops store. Use when the merchant asks what is new, what is waiting, what needs doing today, or wants a morning, daily or end-of-day check.
---

# Morning check

Tell the merchant what needs them today, most urgent first.

1. Call `get_store_overview` for today's numbers and what needs attention.
2. Call `list_new_orders` for the orders they have not reviewed.
3. For each kind of trouble the overview counts, find out which orders it means. Call `list_orders` with the status `late`, `held` or `not_in_shipstation`. Skip the ones with a count of zero.
4. If the overview reports trouble with ShipStation, call `get_sync_status` for what to do about it.

Then report, in this order:

- **Needs you:** held, late and missing orders with their links, trouble with ShipStation, and products out of stock or running low.
- **New orders:** how many, what they come to, and anything unusual about one.
- **Sales:** one line.

Leave out a part with nothing in it. If nothing needs attention, say so in one sentence.

Afterwards, offer to mark the new orders as reviewed. Call `mark_orders_reviewed` only once they say yes, with the `marker` from `list_new_orders`. Orders that came in since then stay new.

You cannot ship, release, refund or cancel an order. Link to it, so the merchant can.
