# Self-hosted fonts

Nunito (variable, wght 200-1000) and JetBrains Mono (400, 500, 700 Latin only), Latin + Latin-ext subsets,
served from our own origin so public pages make no request to Google. Both are SIL Open Font License 1.1
(licence texts alongside). Files come from the `@fontsource-variable/nunito` 5.3.0 and
`@fontsource/jetbrains-mono` 5.3.0 npm packages (JetBrains Mono 700 downloaded directly from Google Fonts,
same OFL license, to cover the branded emails' code chip). The `@font-face` rules live in `src/app/global.css`
and `src/app/api/utils/email/layout.js`.

Yeseva One (400) and Lato (400, 700, 900), Latin subset, are the PawPi Sites typefaces (titles + body), used by
`src/lib/sites/render.js`. Both are SIL Open Font License 1.1 (licence texts alongside), downloaded from Google
Fonts and served from our own origin.

`sites/` holds the other type pairs a business can pick for its PawPi Site (`src/lib/sites/fonts.js`): DM Serif Display,
DM Sans, Playfair Display, Source Sans 3, Young Serif, Work Sans, Bricolage Grotesque, Karla, Poppins, Inter,
Montserrat, Open Sans, Manrope and Fredoka, Latin subset, one file per weight used. All SIL Open Font License 1.1
(licence texts alongside as `OFL-<name>.txt`), from the `@fontsource/*` 5.3 npm packages, served from our own origin.
