---
name: add-product
description: Gathers what a good listing needs and saves it to a RebelShops store as a draft. Use when the merchant wants to add, list or draft a new product, or gives you a description to turn into one.
---

# Add a product

Save a complete draft that the merchant can check and publish.

1. Call `search_products` with `status` set to `all`, for the name and any SKU they gave. If it may already exist, show it and ask before going on.
2. Collect the name, the price and a description, then the options a shopper chooses between, such as size or color. Ask for what is missing in one message, not one question at a time.
3. Ask about cost, SKU, barcode and weight once. They can wait.
4. Show the whole draft and let them correct it.
5. Call `create_product`.
6. Give them the link, and say what is left: pictures, stock, and publishing it.

Rules:

- Never make up a price, cost, SKU, material, size or claim. Leave it out and say that it is missing.
- You may write the description from what they told you. Show it to them before you save it.
- Options with different prices need a price each. Read them back.
- Saving twice makes two products. If the answer was lost, search before you try again.
- You cannot publish, or change a product that exists. Link to it, so the merchant can.
