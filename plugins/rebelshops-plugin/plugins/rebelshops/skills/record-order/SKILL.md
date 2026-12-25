---
name: record-order
description: Adds an order the merchant was already paid for outside RebelShops, on hold. Use when they took an order by phone, in person, at a market or by invoice and want it in their store.
---

# Record an order

Add an order that has already been paid for, after the merchant has heard it back and agreed.

1. **Find the exact products.** Call `search_products`. If a product has options, settle which one. Never pick for them.
2. **Ask for what is missing,** in one message:
   - who bought it: a first name is enough, and a last name, email or phone only if they have it
   - how they paid: cash, bank transfer, a card taken elsewhere, an invoice, or something else
   - how it gets there: the full address if it ships, or that the customer picks it up
   - any discount, and any shipping or tax they charged. RebelShops does not work these out
3. **If it has not been paid for, stop.** RebelShops can only record orders that are already paid. Say so and add nothing.
4. **Call `preview_order`.** This adds nothing.
5. **Read the whole preview back:** every item with its option, quantity and price, then the discount, shipping, tax and total, the customer, where it goes, how it was paid, and every warning.
6. **Ask whether to add it, and wait.** Go on only after a clear yes to this preview. Silence, a new question or a correction is not a yes. An earlier "just add it" is not a yes either, since they had not heard the prices.
7. If they change anything, start again from step 4 and read the new preview back.
8. **Call `create_order`** with the `quote_id` from the preview they agreed to.
9. Give them the order number and the link. Say that it is on hold, that its items have come out of stock, that the customer gets no email, and that it ships only after they release it in the admin.
10. **If `lower_in_shipstation` lists anything,** read out each item and how many. ShipStation is never told about an order with no parcel, so they need to lower its count themselves before marking the order finished. Otherwise the next sync puts those items back on sale.

Rules:

- Never make up a name, address, email or payment method.
- Prices come from the store. If they sold for less, enter the difference as a discount.
- If the answer from `create_order` was lost, call it again with the same `quote_id`. That does not add a second order.
- If the preview ran out, or a price or stock changed since, nothing was added. Make a new preview, read it back and ask again.
- You cannot release, change or cancel an order. Link to it, so the merchant can.
