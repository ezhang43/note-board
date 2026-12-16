## Faster worker setup, review rules and a shorter CLAUDE.md (2026-12-16)

- New crew workers skip the full package install: worktrees Claude Code makes now link `node_modules` from the main folder, and `node scripts/deps.mjs` (in place of `npm ci`) keeps the link only while the packages match. Otherwise it removes just the link and installs the worktree's own copy, so one worker can never rewrite another's packages.
- Vite's cache now lives in a `.vite` folder in each checkout instead of inside `node_modules`, so linked worktrees don't share it.
- New `REVIEW.md` tells `/code-review` what matters most here: anything that could lose a saved board, data loaded from outside, security, and which files to skip. It takes effect once it is on `main`.
- `CLAUDE.md` rules 9 and 10 are shorter: the how-to detail moved into the `crew` and `finish-step` skills. Every owner decision is still there, with its date.
