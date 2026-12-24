# Card fonts

Bold (Instrument Serif: regular) `latin` and `latin-ext` subsets of every heading face in
`src/lib/storefront-theme/fonts.ts`, plus Inter 500 as `body`. Unmodified files from the `@fontsource`
packages (5.x), each under the SIL Open Font License 1.1: https://openfontlicense.org

Adding a face to the theme engine means adding `<font id>-latin.woff` and `<font id>-latin-ext.woff` here.
`fonts.test.ts` fails until you do.
