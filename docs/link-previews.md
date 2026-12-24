# Link previews

What an app shows when someone shares a link to a store, a product or a blog post.

## The pieces

| Where | What |
|---|---|
| `src/lib/social-preview/settings.ts` | What a merchant can choose, with its defaults and limits |
| `src/lib/social-preview/content.ts` | Decides what a card says and shows. No I/O |
| `src/lib/social-preview/card.tsx` | Draws it, for `next/og` |
| `src/lib/social-preview/render.tsx` | Loads fonts and pictures, returns a JPEG |
| `src/lib/social-preview/metadata.ts` | The tags |
| `…/social-image/route.ts` | Serves a card, beside the page it belongs to |
| `src/lib/social-preview/{validate,save}.ts` | Checks and stores what a merchant chose |
| `src/app/api/admin/social-preview/` | Reads and saves settings, and draws unsaved ones |
| `/admin/link-preview`, `src/components/admin/social-preview/` | The editor |

Settings are JSON in `store_config` under `social_preview`. A store without them gets a card anyway.

## What a merchant can choose

A card we design (layout, background colour, headline, tagline, logo, and a photo or up to three products), or finished
artwork that replaces it. Also the title and description beside the picture. Anything left empty follows the storefront,
and the editor shows what that is.

Products and posts keep their own picture and words. They take the store's logo and background colour.

A photo or products chosen for one layout are kept but not used by another. `auto` really is automatic.

## Adding a page a shopper might share

Spread `storeShareTags(share, …)` into its metadata, or `itemShareTags` if the page is about one thing with its own
picture. Always use one of them. Next replaces `openGraph` and `twitter` whole and inherits whichever a page leaves
out, which is how merchants' links came to carry our marketing.

## Rules that are easy to break

- **Serve pictures from outside `/api`.** `robots.txt` closes it and X obeys.
- **Stay under 300 KB.** WhatsApp leaves out a larger picture. `render.tsx` lowers the quality until it fits.
- **A changed card needs a changed address.** Apps cache by address. The `?v=` is a hash of the content, so new
  content takes care of itself. A change to the *drawing* does not: raise `CARD_REVISION` in `content.ts`.
- **Never put our starter copy on a card**, nor a price.
- **A new storefront font needs its files** in `src/lib/social-preview/fonts/`. A test fails without them.
- **A new route that draws cards** goes in `outputFileTracingIncludes` in `next.config.ts`, or it has no fonts in
  production.

## Checking one

`/store/<slug>/social-image` redirects to the store's current card. To see it as an app does, use Facebook's
[Sharing Debugger](https://developers.facebook.com/tools/debug/) or LinkedIn's
[Post Inspector](https://www.linkedin.com/post-inspector/). Both also make their app look again.

A picture that could not be loaded is left off and logged as `[social-preview]`. That card is cached for five minutes
and not a month.

## Outside requests

Letters that our fonts do not have, such as Japanese, are fetched from Google Fonts by `next/og`, and emoji from
jsDelivr. Only those characters are sent, from our server. If emoji cannot be fetched the card is drawn without them.
