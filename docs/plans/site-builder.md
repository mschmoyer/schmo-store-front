# Plan: a site builder that can make any shop look good

**Status:** all six phases built 2026-12-24, in the same pull request as the page background image. Section 1 is
the audit as it stood before that work, kept as the reason for it. What is still open is in section 6.

**Goal:** a merchant with their own pictures and colours can reach a page that looks designed, without
CSS, on a phone as well as a desktop, and with text everyone can read. Two real shops set the bar, as
examples and not as designs to copy: playschmo.com (light paper cards, each with its own ink and
lettering, on a dark illustrated page) and the Schmo Store on RebelShops (dark page, one strong image at
the top, plain below it).

---

## 1. What works today, and what does not

Read from the code, and tried in a browser where marked †.

| Goal | Works today | Gap |
|---|---|---|
| **Page atmosphere** | Page colour. Since 3.26.0, an image behind every page: fill, top or repeat, with a contrast guarantee † | One image for the whole shop. No per-page image, gradient or built-in texture |
| **Hierarchy** | Hero headline up to Display size, 13 fonts, heading weight, case and tracking, 3 type scales | Every other section heading is one size. No eyebrow or intro outside the hero. No third font for accents |
| **Sections** | 12 types, up to 40 a page: add, reorder, duplicate, hide, undo. Lists have an item editor | **Custom pages cannot be edited after they are created**: `PUT /api/admin/pages/[slug]` exists, no screen calls it. No video, gallery, comparison, map or free columns |
| **Section colour** | Newsletter and countdown offer a background | The other ten are fixed: testimonials sunken, the rest page colour |
| **Cards** | Card background colour. Product image shape, fit, alignment, hover | **One text colour for the page and every card.** Light cards on a dark page measure 1.13:1 and block publishing; dark text instead fails on the page. No card lettering, border style or per-section look |
| **Imagery** | Upload with compression, hero framing and focus, hover to second product image | No picker for images already uploaded (`GET /api/admin/media` lists them, nothing calls it). No alt text on any section image. Logo and icon fields in lists are typed text, with no upload |
| **Spacing** | Density for the whole shop | Nothing per section: no padding, width or alignment outside the hero and rich text |
| **Responsive** | Every section reflows; real-width phone and tablet previews | No phone-specific image, order or visibility |
| **Contrast** | Text, muted text and buttons are held to WCAG AA; publishing is blocked on a failure | Status text ("Save 17%") is only held to 3:1 but is small. Brand-coloured links and eyebrows are not checked. The second button of the original "Text over image" hero nearly disappears on light themes † |
| **Structure** | One `h1` on the product page and in a hero | **No `h1` on the product listing, cart, checkout or account, nor on home or custom pages without a hero** † |
| **Decoration** | None | No dividers, frames, tilt, badges or stickers |
| **Safety** | Draft and publish, undo in the session, reset | No history: publishing replaces the only published copy |

Two editor bugs found on the way: a list field drops the cursor at the 61st character, because it swaps
one-line for multi-line while you type †, and rich text is an HTML box, with tags in view.

Custom CSS can do some of this, but it is not an answer for merchants: it has no contrast check, needs our
internal class names, and any later change to those breaks the shop.

---

## 2. Rules for every phase

- **Off by default.** A shop that changes nothing renders the same bytes. Tested, not assumed.
- **General.** Options are named for what they do (`paper`, `outline`), never for a shop. Each is shown in
  at least two unrelated styles before it ships.
- **Contrast is ours to guarantee.** A merchant picks a look; the engine finds inks that can be read on it.
- **A few good choices, not free numbers.** Three spacings that always work beat a pixel box.
- **Draft, preview and shop agree**, and the preview updates without a reload.

---

## 3. Phases

In order of what they unlock. Sizes are relative: S, M, L.

### Phase 1: fix what is broken (S)

1. A page-level `h1` on listing, cart, checkout, account, and on home and custom pages without a hero.
2. Hold status text and brand-coloured text to 4.5:1 on the surface they sit on. Fix the hero's second button.
3. Stop the list editor losing the cursor. Give lists typed fields: image with upload, icon picker, link.

**Accepted when** every storefront route has exactly one `h1`, including with two heroes or none; no text
below 24px measures under 4.5:1 across the six presets; typing 200 characters into a list item keeps them all.
**Tests:** an `h1` count per route; the painted-contrast helper (`tests/fixtures/painted-contrast.js`) over
every preset; a component test for the list editor.
**Note:** 2 changes how some live shops look. It is the one deliberate exception to "off by default", so
list the affected shops first.

### Phase 2: surfaces with their own ink (L) — the one that unlocks the look

A *surface* is a background with its own readable text, muted, border, link and button colours. The engine
already derives these for the page; derive the same set for each surface and scope it in CSS, so whatever
sits on a surface is right without knowing where it is. `brand` bands do this by hand today.

1. Card text colour: automatic by default, or chosen. Light cards on a dark page become possible.
2. Two merchant-defined surfaces beside page, card and brand.
3. Every section picks its surface. Product, testimonial, value and FAQ cards pick theirs.

**Accepted when** a light card on a dark page, and the reverse, publish without a warning and measure 4.5:1
on every word; a new section type gets this with no colour code of its own.
**Tests:** derivation over random palettes for every surface; painted contrast on cards in both directions;
unchanged output for stored themes.

### Phase 3: edit every page, and reuse images (M)

1. Open custom pages in the same customizer, with their own draft, preview and publish.
2. A picker for images already uploaded, and alt text beside every meaningful image.
3. Keep the last ten published versions, with restore.

**Accepted when** a merchant edits an About page without the API; the same image is used twice after one
upload; a bad publish is undone in two clicks; another shop's image or version is never listed or restored.
**Tests:** end-to-end edit, preview, publish on a custom page; tenant isolation on the picker and on
versions; the image sweep must count images used only in an old version (`referenced_media_ids()`).
**Needs a migration** for versions and page drafts.

### Phase 4: rhythm and hierarchy (M)

Shared settings on every section: space above and below (none, small, normal, large), width (narrow, normal,
wide, edge to edge), heading size and alignment, optional eyebrow and intro, a background image using the page
background's fade and contrast rules. Plus an accent font for eyebrows, badges and prices.

**Accepted when** all twelve types take them through one shared component, with no per-type copies.
**Tests:** every type against every value at 320, 390, 768 and 1280px: no overflow, no clipped words.

### Phase 5: card and image treatments (M)

Card styles (`flat`, `outline`, `raised`, `paper`, `ticket`), image treatments (frame, rounded, cutout,
duotone), and a small set of decoration: divider shapes, a slight tilt, tape or stamp corners, dashed rules.
A merchant's own image can be a sticker.

**Accepted when** three unrelated styles use them and none looks like a variation of another. Decoration is
hidden from screen readers, never covers text or a button, and does not move under reduced motion.
**Tests:** hit-testing on every button under decoration; screenshots of each style at two widths.

### Phase 6: new sections and phone control (L)

Gallery, video, columns, comparison table. Show or hide a section by device, and a phone image for the hero and
page background. New presets that use phases 2 to 5, so a new shop starts from them.

**Accepted when** a preset reaches the look in §1 with settings alone and no custom CSS.
**Tests:** page weight and layout shift budgets per preset; the usual e2e on Chromium, plus one manual pass
on iOS Safari, which CI does not cover.

---

## 4. How to tell it worked

- Rebuild both reference looks, and two unrelated ones, with settings alone. Zero lines of custom CSS.
- Every one passes the painted-contrast sweep at 390 and 1280px.
- Stored themes from before each phase render the same bytes, except where Phase 1 says otherwise.

## 5. Not proposed

Free drag-anywhere placement: it is what makes phone layouts and contrast unfixable. Merchant JavaScript:
it would run on a page that takes payments.

## 6. Still open

Added alongside the phases: a logo, browser title, tab icon and app icon for every shop.

- [ ] A manual pass on iOS Safari. CI covers Chromium only.
- [x] Quick add on a phone: the button was clipped by the picture and could not be tapped. It now sits under the price.
      Older than this work; fixing it changes how those shops look.
- [ ] Section links only go to pages of the shop. An outside address falls back to the product list, on purpose
      (`resolveStoreHref`), and the editor should say so beside the field.
- [ ] Videos have no captions track, so the merchant has to rely on YouTube's or Vimeo's.
- [ ] Rich text is still an HTML box, with tags in view.
- [ ] The first six presets carry sample facts ("tell us within two years and we replace it"). A shop that has
      never saved its sections shows them. New shops do not get them at sign-up.
