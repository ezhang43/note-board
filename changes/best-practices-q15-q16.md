## Claude Code hooks in exec form and four new tracked docs pages (2026-12-30)

- Behind the scenes: switched the three project hooks in `.claude/settings.json` (`bash`, `risky`, `typecheck`) from shell form to exec form (`"command": "node"` with `"args": ["${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs", ...]`), so they run reliably on Windows PowerShell without shell quoting or `$CLAUDE_PROJECT_DIR` expansion issues (Q15).
- Verified the `Bash|PowerShell` push-guard hook end-to-end on Windows (Q13).
- Added four new Claude Code documentation pages to `docs/claude-best-practices.md` (pages 18–21: local `/code-review`, customizing Code Review / `REVIEW.md`, `security-guidance` plugin, and permission modes) with their initial fingerprints and summaries (Q16). Nothing in the BusyAnts app changed.
