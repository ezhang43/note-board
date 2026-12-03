## Gemini cross-review (2026-12-03)

- 2026-12-03 Owner asked for every change to be peer reviewed by Gemini as well as Claude. Owner picked: none for `low`/wording, Gemini 4 Neon Medium for `medium`, Gemini 4 Neon High for `high` (CLAUDE.md rule 10, `scripts/gemini-review.mjs`). Gemini's findings are checked against the code before acting; code Gemini writes through `foreman` is reviewed by Claude.
- 2026-12-03 The diff goes to Gemini as a temp file it may read, because headless Antigravity can't run git (commands need a permission prompt it can't show). Chosen over loosening Antigravity's permissions.
- 2026-12-03 The Antigravity CLI is only on the owner's Windows computer, so sessions elsewhere report `GEMINI: needs coordinator run` and leave their pull request unmerged; the crew coordinator runs it.
