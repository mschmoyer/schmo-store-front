# Card fonts

Bold (regular where that is the only weight) `latin` and `latin-ext` subsets of every heading face in
`src/lib/storefront-theme/fonts.ts`, plus Inter 500 as `body`. Unmodified files from the `@fontsource`
packages (5.x), under the SIL Open Font License 1.1 (https://openfontlicense.org), except Permanent Marker,
which is under Apache 2.0 and has no `latin-ext`.

Adding a face to the theme engine means adding `<font id>-latin.woff` and `<font id>-latin-ext.woff` here.
`card.test.ts` fails until you do.
