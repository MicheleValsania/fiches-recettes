Fonts embedded in the exported PDF (`src/utils/sheetPdf.ts`), loaded only when a PDF is made.

- `Manrope-Regular.ttf`, `Manrope-Bold.ttf`, `Fraunces-Bold.ttf`: static instances of the variable fonts of
  `@fontsource-variable/manrope` and `@fontsource-variable/fraunces` (latin + latin-ext). SIL Open Font License 1.1.
- `Symbols.ttf`: subset of DejaVu Sans (arrows, ≥ ≤, check marks, Greek, Cyrillic), used for the characters the
  other fonts do not have. Bitstream Vera / DejaVu license.

jsPDF reads TrueType files only, not the WOFF2 files used by the page.
