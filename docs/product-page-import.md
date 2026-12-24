# Creating a product from a web page

Products → More → **Import from a web page**. A merchant gives a link, checks what the page said, and saves
a draft. Nothing is stored before "Save draft", and nothing here can publish.

## The flow

| Step | Route | Writes |
|---|---|---|
| Read the page | `POST /api/admin/products/from-page/preview` | Nothing |
| Copy each picked image | `POST …/from-page/image`, one image per request | The media library |
| Save the review | `POST …/from-page` | One draft product with its variants, in one transaction |

| Code | Does |
|---|---|
| `src/lib/net/` | Fetches an address somebody else chose. Use it for any such fetch, not only this one |
| `src/lib/catalog/page-import/` | Turns HTML into product fields, and a review into a draft |
| `src/components/admin/catalog/from-page/` | The two screens |

## Where values come from

Best source first, field by field: schema.org data (JSON-LD, then microdata), then Open Graph and product
tags, then the page's heading and title. The review says which source filled each field.

- **Price is asked about, never assumed.** A supplier's page shows the merchant's cost and their old shop
  shows their price. They look the same, and guessing wrong sells stock at a loss. A price in another
  currency is shown but not offered.
- **Options are all or nothing.** They are read from size, color, material and pattern, or from Shopify's
  `Name - Red / S` names, and only when that tells every variant apart. Up to 250 variants.
- **A barcode needs a correct check digit.** A wrong one is a mis-pick in a warehouse.
- **Images are copied, never linked.** They pass the same checks as an upload. Copies that end up on no
  product are deleted by the usual sweep after 7 days.
- **Claims are flagged.** A description that mentions delivery, returns or a warranty gets a warning,
  because those are the other shop's terms.

## Sites that say no

A 401, 403, 429, robot check or sign-in page ends the attempt. We do not retry, wait it out, send a
browser's headers, or take the page some other way. The merchant is told why and sent to "Add product". If
an image host refuses, the rest of its images are not requested and the product can be saved without them.

This is common. While building it, Etsy, Newegg, LEGO and several large Shopify stores refused requests
from a data center.

`robots.txt` is not read. This makes one request for one page a person chose; it does not crawl.

## Safety

The page, its redirects, its DNS and its text are all treated as hostile.

- HTTPS on port 443 only. No IP addresses, credentials or internal names in the link.
- Every address a name resolves to must be public, and the connection goes to the address that was checked,
  so a second DNS answer cannot change it. Each redirect is checked the same way, up to 5.
- A private address and a name that does not exist get the same message, so the box cannot be used to map
  our network.
- 15 seconds for a page and 20 for an image, lookup and redirects included. 5 MB for a page, counted after
  decompression.
- 30 pages and 200 images per store in 10 minutes.
- Text is reduced to plain text that cannot become markup again, however many times it was escaped.
- The save body has no status, stock, store or image address, and unknown keys are refused. Category and
  images must belong to the caller's store.
- No cookies, referrer or merchant details are sent. The review shows the site's own images, so the
  merchant's browser contacts that site, without a referrer.

## Why there is no AI in it

| | Published data (built) | A language model |
|---|---|---|
| Cost | None | About $0.001 to $0.002 a page with `gpt-4o-mini` (December 2026 prices, about 8,000 tokens in and 600 out) |
| Same page twice | Same answer | May differ |
| When unsure | Leaves the field blank | Can produce a believable price or spec |
| A page written to mislead it | Text is only ever text | Instructions on the page can steer the answer |
| Page with no product data | Name, description and images at best | Can often find price, options and specs in the text |
| Option names, tidier copy | No | Yes |
| Site that refuses us | Cannot read it | Cannot read it |
| Page text leaves the platform | No | Goes to the model's provider |

Most shops publish product data because search engines want it, and there an exact copy beats a good guess.
A model earns its place only on the pages that do not. If those turn out to matter, add it as a last source
that fills blanks: the merchant asks for it, it never sets price, SKU or barcode, its values are labelled
as guesses, and each one must appear in the page's text.

## Limits

- Pages that build themselves with JavaScript show only what is in the first response.
- Variants kept only in a shop's own scripts are not read, WooCommerce's among them. The review says when a
  page sells versions it could not read.
- A price that appears only as text on the page is not read.
- No dimensions, stock, sale price, reviews or specification tables.
- SVG and AVIF images are refused, as they are for uploads.
- One page at a time.
- The page's address is not stored. Migration 048 (PR 25) adds `products.sourcing_url`. Once it is on main,
  offer "This is my supplier's page" on the review and store the address there.
- The merchant is told to pick only images they may use. Nothing can check that.
