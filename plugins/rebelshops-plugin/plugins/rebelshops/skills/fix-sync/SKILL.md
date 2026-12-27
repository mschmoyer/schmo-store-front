---
name: fix-sync
description: Explains why products, stock or orders in a RebelShops store do not match ShipStation, and how to put each problem right. Use when the merchant says a sync failed or is stuck, stock looks wrong, a product is missing, or asks about an SKU warning.
---

# Fix a sync

Find out what is wrong, say what it affects, and give the merchant the next step.

1. Call `get_sync_status`.
2. **If ShipStation is not connected,** or refused the connection, that comes first. Nothing else can be fixed before it. Send them to Integrations in the admin.
3. **If a sync is running,** say which parts are done and which are left. Do not give a percentage. Check again about once a minute until it ends, then say what it did.
4. **Explain each problem** in plain words: which SKU, what is wrong, whether its stock is still updating, and what to do about it. Put the ones whose stock has stopped first. If nothing has to be done about one, say that.
5. If orders are the worry, call `list_orders` with the status `not_in_shipstation`.
6. If the last sync failed, or they have just put something right, offer to start a new one. Call `start_sync` once they say yes, then follow it as in step 3. Starting is not finishing: do not say that it worked before it has.

Rules:

- A new sync does not fix two products that share an SKU, or an SKU that differs between the two sides. The merchant changes the SKU first, then syncs.
- Do not guess which of two products is the right one. Show both and ask.
- Never suggest deleting a product to clear a warning. That loses its stock and history.
- You cannot change an SKU, a stock count or the ShipStation connection. Say where to do it.
