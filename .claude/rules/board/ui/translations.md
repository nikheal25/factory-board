---
paths:
  - "apps/web/src/i18n/translations/**"
  - "apps/mobile/src/i18n/translations/**"
---

# Translations of Board copy

Made wrong on ticket 07: the generator was run at the root, where it fails, and then its unformatted output made a diff of 640,000 lines. Later the catalogs were filled while the copy was still changing, and 197 texts had to be done again.

- Translate last, when the copy is final. `docs/internals/14_i18n.md` says how the catalogs work.
- Generate inside each app: `(cd apps/web && command vp run i18n:generate)` and `(cd apps/mobile && command vp run i18n:generate)`. The mobile catalogs hold Board texts too, because their config reads `packages/client-runtime/src`.
- Format both folders with `command vp fmt` right after, before looking at the diff.
- `command vp run i18n:check` passes while a text is still English. Compare each new key with `en.json` and translate what is equal.
- Board, Sub-canvas, Box, Line, OUTPUT, Check, Human approval, Start and Trigger stay in English in every language.
- A setting or a button named in a sentence is written as that language's catalog writes it: Labs is "Experimentos" in Spanish.
- A translator sees one sentence with no screen. Tell it what "it" stands for, or write the noun in the English.
