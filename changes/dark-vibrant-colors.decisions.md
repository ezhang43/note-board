## More vibrant dark mode colors (2026-12-04)

- 2026-12-04 Owner pick for job 382 ("can you also change at least some of the colors to be more vibrant and colorful when in dark mode"): owner chose Option B ("Bold color") from the three dark-mode mockups (`docs/mockups/job-382/`). Light mode stays untouched.

- 2026-12-04 Job 382 (vibrant dark mode, Option B). Calls made while building:
  1. **Dark swatch contrast floor moved from 7:1 to WCAG AA (4.5:1 for text, 3:1 for icons/borders):** the earlier 7:1 floor in `src/model/theme.test.ts` was a recommended call from 2026-10, not an owner rule. Owner picked B for more vibrant dark colors, whose jewel fills sit around 6.23:1–8.5:1 with `--ink` and 6.32:1+ with swatch text (bold placeholders >= 4.71:1) — well above WCAG AA 4.5:1. Uncolored dark surfaces (`--canvas`, `--surface`, `--card-bg`, `DARK_COLUMN_DEFAULT`) and all light-mode checks keep the 7:1 floor.
  2. **Dark swatch "stays dark" ceiling (`contrast('#000000', bg)`):** relaxed from `< 3` to `< 3.5` (grass `#37660C` is `3.08:1` against black) so vibrant jewel tones aren't rejected as light pastels (which sit at 6–19:1).
  3. **Collapsed colored cards in dark mode:** keep the 3px top accent bar and bottom hairline on open colored cards (`.card.tinted:not(.collapsed) .card-header`) only, so a collapsed colored card stays filled uniformly top to bottom into all four rounded corners (keeping the 2026-10-21 collapsed-card rule and avoiding uneven corner thickness at the 10px radius).
  4. **Dark mode card header text tokens:** apply `--ink-soft`, `--ink-faint`, and `--placeholder` = `var(--tint-text)` to all `:root[data-theme='dark'] .card.tinted .card-header` (not only `.bold-tint`), since all 24 swatches now use full-strength colored tops in dark mode.
  5. **Uncolored dark column default (`DARK_COLUMN_DEFAULT`):** updated from `#2A2825` / `#3D3A35` to `#262420` / `#433F37` to match Option B's `--card-bg` and `--card-edge` (14.11:1 with `DARK_INK`).
  6. **Checked checkbox tick stroke in dark mode:** updated the inline SVG tick stroke from `#241a08` to `#1a1304` to match Option B's `--on-accent`.
