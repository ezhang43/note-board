## Claude Code worktree baseRef and TypeScript LSP plugin (2026-12-30)

- Behind the scenes: set `worktree.baseRef` to `"head"` in `.claude/settings.json` so `claude -w` and subagent worktrees branch from the checked-out `build/v1` branch instead of `origin/HEAD` (`main`) (Q17).
- Enabled the official `typescript-lsp@claude-plugins-official` code-intelligence plugin in `.claude/settings.json` and recorded both decisions in `docs/claude-best-practices.md` (Q18). Nothing in the BusyAnts app changed.
