# Claude Code best practices: what we follow

Owner request, 2026-10-29: follow Anthropic's Claude Code best-practices pages, and when a page
changes, apply the change that day.

- **Last checked: 2027-01-01** (pages 1 to 21 below were fetched and every fingerprint matched; page 22 was added after that; changelog skimmed through 2.1.358, still the newest; `llms.txt` checked for new pages).
  2026-12-16, partial check (changelog skimmed to 2.1.348; page fingerprints not refreshed): applied
  `worktree.symlinkDirectories`, a root `REVIEW.md`, and a shorter `CLAUDE.md` rules 9 and 10 (rows below).
  The 2026-11-15 check was the last one with the installed Claude Code at 2.1.325.
- Paraphrased, not quoted. Section names are the page's own headings, so the daily check can find them.
- Anthropic's older engineering post, `https://www.anthropic.com/engineering/claude-code-best-practices`
  ("Claude Code: Best practices for agentic coding"), now answers with a permanent redirect (HTTP 308) to
  page 1 below. It has no separate content to follow any more.

## How the daily check works

1. Fetch each `.md` URL below (add `.md` to the page address for plain markdown; `curl` works).
2. Compare with this file: first the **fingerprint** (first 12 characters of the SHA-256 of the fetched
   `.md`; if it matches, the page is unchanged and you are done), then the **headings** and the
   **recommendations** in each summary. A new, removed or reworded recommendation, a new default, a
   renamed setting or a new heading is a change.
3. Also skim `https://code.claude.com/docs/en/changelog.md` for entries about CLAUDE.md, skills, hooks,
   subagents, settings or permissions.
4. For each change: apply it the same day if it is safe, then update the summary, the status and the
   fingerprint here. If it touches saving, sync, sharing, security, permissions or pushing to
   `build/v1` / `main`, or contradicts a rule in `CLAUDE.md` or `docs/decisions.md`, do not apply it:
   put it to the owner as a question with a recommended answer.
5. Use a branch and a pull request as usual (`CLAUDE.md` rule 9). The check itself needs no code review
   (documents only) unless it changes `.claude/settings.json` or `scripts/claude-hooks.mjs`.

## Pages checked

| # | Page | URL | Fingerprint |
| - | - | - | - |
| 1 | Best practices for Claude Code | https://code.claude.com/docs/en/best-practices.md | e2bcb8d2a6a3 |
| 2 | How Claude remembers your project (CLAUDE.md, rules, memory) | https://code.claude.com/docs/en/memory.md | 3447c3cbd3c8 |
| 3 | Extend Claude with skills | https://code.claude.com/docs/en/skills.md | d6488dd72290 |
| 4 | Create custom subagents | https://code.claude.com/docs/en/sub-agents.md | 1b612cc21c76 |
| 5 | Automate actions with hooks (guide) | https://code.claude.com/docs/en/hooks-guide.md | 1116ad08513c |
| 6 | Hooks reference | https://code.claude.com/docs/en/hooks.md | 80d52791e338 |
| 7 | Settings files and precedence | https://code.claude.com/docs/en/settings.md | 0f94eb4bb232 |
| 8 | Configure permissions | https://code.claude.com/docs/en/permissions.md | ca1ee8630f27 |
| 9 | Manage costs effectively | https://code.claude.com/docs/en/costs.md | fda98ee100ef |
| 10 | Common workflows | https://code.claude.com/docs/en/common-workflows.md | 87ccb8fdb6a0 |
| 11 | Orchestrate teams of Claude Code sessions (agent teams), added 2026-11-29 | https://code.claude.com/docs/en/agent-teams.md | efc422b0055f |
| 12 | Keep Claude working toward a goal (`/goal`), added 2026-11-29 | https://code.claude.com/docs/en/goal.md | 3d396460373a |
| 13 | Use Claude Code in the cloud (Claude Code on the web), added 2026-11-29 | https://code.claude.com/docs/en/claude-code-on-the-web.md | 23ab3bb2d415 |
| 14 | How Claude Code uses prompt caching, added 2026-11-29 | https://code.claude.com/docs/en/prompt-caching.md | ac56c8a81f17 |
| 15 | Explore the context window, added 2026-11-29 | https://code.claude.com/docs/en/context-window.md | 721e79d458d9 |
| 16 | Run agents in parallel, added 2026-11-29 | https://code.claude.com/docs/en/agents.md | 90daa13b09c8 |
| 17 | Run parallel sessions with worktrees, added 2026-11-29 | https://code.claude.com/docs/en/worktrees.md | 7f7fc04b823a |
| 18 | Review locally with `/code-review`, added 2026-12-30 | https://code.claude.com/docs/en/code-review-local.md | 20a30d05db00 |
| 19 | Customize Code Review (`REVIEW.md`), added 2026-12-30 | https://code.claude.com/docs/en/code-review-customize.md | 7df8d4c0ad50 |
| 20 | Catch security issues as Claude writes code (`security-guidance`), added 2026-12-30 | https://code.claude.com/docs/en/security-guidance.md | 7d01e32fb36e |
| 21 | Choose a permission mode, added 2026-12-30 | https://code.claude.com/docs/en/permission-modes.md | f37fae6be6b7 |
| 22 | Security, added 2027-01-01 | https://code.claude.com/docs/en/security.md | 80cef4140064 |

Pages 11 to 15 were added on 2026-11-29 (owner approved); pages 16 and 17 were added later that day (owner
approved); pages 18 to 21 were added on 2026-12-30 (owner approved Q16); page 22 was added on 2027-01-01,
after that day's check (owner approved Q20). All loaded, none 404.

**Check, 2027-01-01.** Nothing changed on Anthropic's side: all 21 fingerprints match and no version is newer
than 2.1.358. Gemini (second opinion) could not open the live pages, so it compared this file with our own
repo instead. Each finding was checked against the saved pages and the code:
- Held up, corrected below: who signs off high-risk work (page 1), the `includeGitInstructions` note (page 2),
  `spec-checker` being read-only by instruction only (page 4), what the `risky` hook does (page 6), which cloud
  sessions skip our settings (page 7), and how `/check-pr` names its target (page 18).
- Held up, needs the owner: two hooks look at the main folder when the work is in a worktree (**Q19**).
- Did not hold up: "the push guard misses `Monitor` commands". The hooks reference says a `Bash` matcher
  receives a Monitor command as a Bash call, so the guard does read it.
- Found by Claude: 13 project skills, not 12; and an untracked page with a best-practices section (**Q20**).

**Full check, 2026-12-30.** All 17 fingerprints refreshed (all changed since 2026-11-29; Page 16 was wording-only, the rest had material updates reflected below) and summaries added for Pages 11–15. Changelog skimmed 2.1.349 to 2.1.358:
- **2.1.358 (Dec 24)**: Windows auto mode now inspects indirect Git Bash `rm` targets (e.g. `cd out && rm -rf *`).
- **2.1.354 (Dec 21)**: Claude **Opus 5.6** and **Sonnet 5.6** (1M context) are now defaults (saved 5.5 picks migrate; effort resets to `medium`); startup/`/status` warning when `MEMORY.md` exceeds 200 lines or 25 KB; `/doctor prompt-audit` now audits saved memories too; `/code-review --base` bug fixed; background worktree and busy-Windows worktree fixes; `sandbox.filesystem.ask` added; `/goal` limit raised to 8,000 chars; `/usage` overcounting fixed.
- **2.1.353 (Dec 18)**: `/code-review` skips compiler/typechecker errors to focus on runtime bugs; MCP server skills GA; user-level `disableAllHooks`/`disableSkillShellExecution` win over project `.claude/settings.json`; auto mode shows Claude `permissions.deny` rules so it hits them less.
- **2.1.352 (Dec 17)**: `/code-review --stack` added and minor findings hidden by default (`--include-nits`); per-parameter MCP deny/ask rules (`mcp__server__tool(param:val)`); faster Windows Grep/Glob and dev-server cleanup.
- **2.1.349 (Dec 16)**: interactive sessions no longer auto-load uninstalled plugins from project `enabledPlugins` when `extraKnownMarketplaces` is set (install them or run `/reload-plugins` on a new machine); concurrent subagent cap raised from 20 to 64 (32 on ≤4 GB RAM).
- Four new owner questions added from this check: **Q15** (exec-form hooks for Windows PowerShell safety), **Q16** (track 4 new `llms.txt` pages), **Q17** (`worktree.baseRef`), and **Q18** (TypeScript LSP plugin). Nothing in `.claude/settings.json` or `scripts/claude-hooks.mjs` was changed automatically.

**Weekly check, 2026-11-29 (later run).** The fingerprints of pages 1 to 10 were refreshed: all ten had
changed since 2026-11-15, but the diffs were wording, example and feature-doc edits. Every heading list
and every recommendation in the summaries below still holds. Small facts worth knowing, none needing a
change here: the costs page now says agent teams use about 7x the tokens "when teammates run in plan
mode"; the hooks reference says that for `Stop`, `SubagentStop`, `TaskCompleted` and `TeammateIdle` hooks,
a stderr containing "No such file" turns exit 2 into a non-blocking error (our hooks are `PreToolUse` and
`PostToolUse`, so this does not reach them); the permissions page now says rules from every settings level
are combined by default. Changelog 2.1.326 to 2.1.332: `/code-review` now reports only bugs and CLAUDE.md
violations (`/simplify` covers cleanups), a new `PreSkillShellCommand` hook event, and `onFailure: "block"`
also works for `mcp_tool` hooks; nothing for us to change.

**Agent teams: not adopted (2026-11-29).** The feature is experimental and off by default. It needs the
environment variable `CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`, which is a settings change, and the crew
(a coordinator plus background workers, each in its own worktree) already covers the same need. Revisit
only if the page stops calling it experimental.

**Weekly `/usage` check (2026-11-29).** The owner runs `/usage` once a week on the Windows computer to see
which skills, subagents, plugins and MCP servers use the most. It counts only that computer's sessions, not
cloud sessions or other devices (the costs page says the figures come from local session history on this
machine).

Index of all pages (to spot new ones): https://code.claude.com/docs/llms.txt. Pages 6 and 8 are large
reference pages; this first pass read their headings and the sections that give advice (hook security,
permission rules, project allow rules), not every field. Their fingerprints still catch any change.

Changelog skim, 2026-11-15 (2.1.320 to 2.1.325): nothing needs a change here. Scheduled tasks and `/loop`
now ask before running a skill that declares `allowed-tools` or hooks; none of ours do. Other entries
cover sandbox and permission-check fixes, plugins and worktree safety, which touch no file we keep.
Also in 2.1.323: `/security-review` now asks before it runs (outside auto and bypass modes), and the sandbox
makes `git worktree add|move|remove` read-only (workers get their worktree from the crew coordinator, so
that part does not touch us). The `/security-review` prompt may stop a background worker at `finish-step`
step 4, where nobody can answer: Q14.

Headings seen on 2026-11-15 that this file's lists do not name, read and judged to need no change (feature
docs, not advice): memory (AGENTS.md sections, startup warning for files over 200 lines, 4 MiB skip, `CLAUDE_CODE_NEW_INIT`);
skills (`skillOverrides`, `/run-skill-generator`, skills synced from claude.ai, `skillListingBudgetFraction`);
sub-agents (output scanning, API errors, extended thinking and effort); permissions (PowerShell rules, a comment
on a permission prompt); costs ("Understanding changes in Claude Code behavior"); common-workflows ("Work in
notes and non-code folders"). Two items are questions: Q13 and Q14.

---

## 1. Best practices for Claude Code

**Headings (all of them):** Deterministic and non-deterministic instructions; Tell Claude what it can't
see (Write a specific prompt; Brainstorm with Claude first; Keep CLAUDE.md short; Scope rules to one part
of the codebase; Put team procedures in skills; Connect the tools Claude needs); Give Claude a check to
run (Review against your spec; Enforce the check with a Stop hook); Enforce the rules that can't have
exceptions (Enforce steps with hooks; Limit access with permission rules and the sandbox; Choose who a
rule applies to); Change a default (Change the permission mode; Change the model and effort; Know what
subagents cost; Keep cost and context down); Steer the session; Let Claude run without you (Run Claude
from a script; Start runs on a schedule or an event; Run sessions in parallel); What you can stop doing;
Related resources.

**Summary of the advice**

- Two kinds of instruction: ones the model may or may not follow (prompt, CLAUDE.md, skills) and ones the
  harness always applies (hooks, deny rules, managed settings). Let Claude decide by default. Anything
  with zero exceptions becomes a hook or deny rule; if you keep adding emphasis to a CLAUDE.md line,
  it belongs in a hook. Delete hooks that only encode preferences.
- Write down only what Claude can't find by reading the repo, or would waste time rediscovering each
  session. Test: could it find this by reading the code, and would it actually look? If yes to both,
  leave it out.
- Specific prompts (name the file, the symptom, what "fixed" looks like); hand over files with `@`,
  screenshots, piped output. "Think hard" style phrases are ordinary text; effort level is the real
  control. `be ambitious` still helps for scope. For vague ideas, ask Claude to interview you and write a
  `SPEC.md`, then build from it in a fresh session.
- Keep CLAUDE.md short (the memory page says under 200 lines): exact commands to check work and run one
  test file, misleading places in the code, decisions not in the repo, anything corrected twice. Check
  loading with `/context all`. `/init` drafts one; `/doctor` suggests cuts; `/doctor prompt-audit` flags stale
  or contradicting instructions. Personal notes go in `CLAUDE.local.md`, which is gitignored. Adding
  IMPORTANT does not fix an ignored line.
- Rules that only matter in one area go in `.claude/rules/` with a `paths:` filter.
- Team procedures go in skills (name and description always listed, body loaded on use). Use
  `disable-model-invocation: true` for skills with side effects (such as a release) so only the person
  starts them. The same "only what Claude can't find" test applies.
- Connect tools: prefer a CLI (`gh`) over MCP; disable MCP servers you don't use (their tool names ride
  along in context); code-intelligence plugins help typed languages.
- Give Claude a pass/fail check (tests, build, linter, screenshot) and ask for evidence (command and
  output), not "all tests pass". Strength ladder: the prompt, `/goal`, a `Stop` hook (exit code 2 sends
  Claude back to work; capped at eight blocked stops in a row; `CLAUDE_CODE_STOP_HOOK_BLOCK_CAP` raises it), or a fresh-context reviewer
  (`/code-review`, or a subagent told to review against the spec and skip style). `/verify` runs the real
  app.
- Hooks (shell, HTTP, MCP tool, prompt or agent): `command`, `http` and `mcp_tool` are deterministic; add
  `onFailure: "block"` when a crashing hook should also stop the action. Under `--bare`, hooks passed via
  `--settings` do not run, and structured output matching a JSON schema can end a turn even if a `Stop` hook
  blocks. Example hooks: format after edit, block edits to protected folders. Don't overdo it; keep the
  enforced set small (forty is a smell).
- Permissions: `deny` rules hold in every mode, including auto and `bypassPermissions` (the `.env`
  example); `Edit(./path/**)` deny also blocks some shell edits. A `Read` deny catches `cat .env` but not
  a script that opens it. The sandbox (`/sandbox`) is the OS-level limit. Where a rule lives decides who
  gets it: `settings.local.json` and `~/.claude/settings.json` are personal; committed `.claude/settings.json`
  is the team's (its allow rules wait for the trust dialog); managed settings are the organization's.
- Defaults: new interactive terminal and VS Code sessions start in auto mode (a classifier reviews risky
  actions; deny rules and `PreToolUse` hooks run first; `autoMode` config only works in `~/.claude/settings.json`,
  keep `"$defaults"` in each list). Effort: `medium` default; raise to `high`/`xhigh` for subtle bugs, lower
  for quick back-and-forth, `max` rarely, `ultrathink` for one prompt. `idleCompaction` compacts idle sessions
  (~200K+ tokens on 1h cache). Subagents cost tokens and can be slower; use them for parallel work, noisy
  output, an independent reviewer, or fewer tools. Use `model: haiku` for simple ones, `tools:
  Read, Grep, Glob` for a read-only reviewer. Use `/usage`, `/clear` between unrelated tasks, `/compact`
  with a focus.
- Steer: `Esc` to stop, `/rewind` (checkpoints cover only files Claude's file tools edited, not Bash
  changes), `/clear` after two failed corrections, `/btw`, `/rename` plus `--resume`.
- Unattended runs, five questions: does it know what done looks like; can it check its own work; what may
  it touch; what stops it (`--max-turns`, `--max-budget-usd`, spend limit); where does the result go and
  who signs off. Scripts: `claude -p` with `--bare`, `--allowedTools`, `--permission-mode dontAsk` (clean up
  `claude -p --worktree` manually with `git worktree unlock` then `remove`).
  Scheduled work: `/loop` in-session, `/schedule` cloud tasks (protect `main` with a branch rule the task
  cannot bypass). Parallel work: one worktree per session (`claude -w`), `.worktreeinclude` for needed
  gitignored files, keep the install command in CLAUDE.md for new checkouts, `/batch` for big mechanical
  changes, a second session as independent reviewer.
- Things to stop doing: managing context aggressively, emphasis words, subagents just to protect context
  or "for a better answer", "think hard" phrases, "keep going, don't be lazy" lines, and describing
  architecture and file layout in CLAUDE.md.

**What we do**

| Recommendation | Status | Notes |
| - | - | - |
| Hard rules as hooks/deny rules, not prose | Followed | `scripts/claude-hooks.mjs`: refuse `pkill`/`killall`, force pushes and pushes to `main`/`build/v1` (`bash`), type check after edits (`typecheck`, exit 2), a reminder before editing risky files (`risky`). Three hooks only. Credential folders of the connector are in `permissions.deny`. |
| Only what Claude can't see; short CLAUDE.md | Followed | 70 lines; rules 9 and 10 trimmed 2026-12-16 (about 2,240 to 1,900 words): procedure detail moved to the `crew` and `finish-step` skills, the owner's decisions kept with their dates. |
| Exact check commands, and how to run one test file | Gap, fixed here | `CLAUDE.md` Commands now names the three checks and the one-file forms of Vitest and Playwright. |
| Install command for new worktrees | Followed | `node scripts/deps.mjs` (2026-12-16): worktrees Claude Code makes link `node_modules` from the main folder (`worktree.symlinkDirectories` in `.claude/settings.json`); the script keeps the link while the packages match, else drops the link only and runs `npm ci`. Vite's cache moved to `.vite` per checkout so linked worktrees don't share it. |
| `CLAUDE.local.md` gitignored | Gap, fixed here | Added to `.gitignore`, with `.claude/settings.local.json` (the page says to ignore it yourself when created by hand). |
| Compaction focus (from the costs page) | Gap, fixed here | New "When compacting" section in `CLAUDE.md`. |
| Brainstorm/interview before a spec | Followed | `/grill-with-docs` writes answers into `SPEC.md` and `docs/decisions.md`. |
| Procedures in skills; manual-only for side effects | Followed, one open question | `finish-step`, `check-pr`, `crew`, `spec-check` are skills. `grill-with-docs`, `review-animations`, `improve-codebase-architecture` are manual-only. See Q3. |
| Tools via CLI | Followed | `gh` for GitHub; no project MCP servers committed. |
| A pass/fail check and evidence | Followed | Rule 3 (unit and browser tests, tests written first), CI check "All tests", reports must say what ran. |
| Independent reviewer, skip style | Followed | Rule 10 (`code-review` at a level by risk), `spec-check` skill and `spec-checker` agent. Root `REVIEW.md` (2026-12-16) gives `/code-review` our review-only rules: saved-board safety, untrusted loaded data, security, files to skip. It is read from `main`, so it takes effect once published. |
| `Stop` hook to enforce a check | Not followed | Question Q4. |
| Path-scoped `.claude/rules/` | Not followed | Question Q2. |
| Deny rules for secrets | Followed | The repo holds no secrets (`.env.production` has public client IDs only); the connector's local credential folders are denied. See Q5 for an optional extra. |
| Sandbox, auto mode, effort, model, `/clear`, steering | Not applicable | Per-person or per-session choices, not repo files. (`autoMode` is ignored in project settings anyway.) |
| Subagent cost controls | Partly followed | `spec-checker` has a limited tool list. No `model` set: Q6. |
| Unattended-run checklist (done, check, touch, stop, sign-off) | Mostly followed | Done = spec and tests; check = finish-step and CI; touch = worktrees plus the bash guard; sign-off = PR and CI, plus the coordinator's `/check-pr` for high-risk (the owner only for a real bug, clash or data-loss risk; rule 9). No turn or spend cap is visible in the repo: Q7. |
| Worktree per parallel session | Followed | The crew runs one worktree per job, each on its own test ports. No `.worktreeinclude` needed: nothing gitignored is required to build. |
| Protect `main` with a branch rule | Cannot verify from the repo | GitHub setting: Q8. |
| Run `/doctor prompt-audit` | Not done yet | Needs an interactive session: Q9. |

## 2. How Claude remembers your project

**Headings:** CLAUDE.md vs auto memory; CLAUDE.md files (When to add; Choose where to put; Set up a
project CLAUDE.md; Write effective instructions; Import additional files; How CLAUDE.md files load;
Organize rules with `.claude/rules/`; Manage CLAUDE.md for large teams); AGENTS.md; Auto memory; View and
edit with `/memory`; Troubleshoot memory issues.

**Summary**

- Add to CLAUDE.md when Claude repeats a mistake, a review catches something it should have known, or you
  retype the same correction. Keep it to facts held every session; multi-step procedures and
  single-area rules move to skills or path-scoped rules.
- Project file at `./CLAUDE.md` or `./.claude/CLAUDE.md`; personal `./CLAUDE.local.md` (gitignore it);
  files above the working directory load at launch, subdirectory ones on demand. Confirm with `/context`.
- Write concrete, checkable instructions; under 200 lines per file (longer files cost context and reduce
  adherence); group under headers and bullets; remove contradictions (Claude may pick one arbitrarily).
  `@path` imports organize but do not save context. `/doctor` proposes trims of content derivable from the
  code (directory layouts, dependency lists, architecture overviews); keep pitfalls, rationale and unusual
  conventions. `/doctor prompt-audit` (v2.1.283+) audits instructions, skills and agents.
- Block-level HTML comments in CLAUDE.md are stripped before loading: free maintainer notes.
- Per-file size caps for on-demand files (40,000 characters on a 200K window; 150,000 on a 1M window on
  newer models).
- CLAUDE.md is context, not enforcement; must-run steps belong in hooks. If CLAUDE.md sets commit or PR
  rules, turn off the built-in ones with `includeGitInstructions` and set `attribution`.
- After `/compact` the root CLAUDE.md is re-read from disk; conversation-only instructions are lost.
- `AGENTS.md` is read only when no CLAUDE.md exists (unless configured); auto memory is the model's own
  notes, browsable with `/memory`.

**What we do:** root `CLAUDE.md` of 70 lines in headed sections, concrete rules, no imports, no
`AGENTS.md`, no auto-memory reliance (project rules live in `CLAUDE.md` and `docs/decisions.md`). Note from
2026-12-30 check: `CLAUDE_CONFIG_DIR` (2.1.347+) no longer auto-loads `~/.claude/CLAUDE.md` or
`~/.claude/rules/`; `MEMORY.md` enforces its 200-line / 25 KB cap on writes and warns at startup / `/status`;
external symlinks in `.claude/rules/` need approval and UNC symlinks are ignored. Gaps fixed earlier:
`CLAUDE.local.md` ignored, compaction note. Open: Q2, Q9. `CLAUDE.md` does set pull request
rules (5, 8, 9, 10) but no commit-message format; they add to the built-in instructions and no clash has been
seen, so `includeGitInstructions`/`attribution` stay untouched. Revisit if Claude follows the built-in ones instead.

## 3. Extend Claude with skills

**Headings:** Bundled skills (`/doctor`, `/verify`, `/run`, `/simplify`, run-your-checks-before-commit);
Getting started; Choose where skills load; Configure skills (Types of skill content; Frontmatter
reference; Add supporting files); Control who invokes a skill; Skill content lifecycle; Pre-approve
tools; Pass arguments; Advanced patterns (dynamic context, run in a subagent); Find unused skills;
Evaluate and iterate; Share skills; Troubleshooting.

**Summary**

- Make a skill when you keep pasting the same procedure, or a CLAUDE.md section became a procedure.
- Frontmatter is optional but `description` is recommended: say what it does and when to use it, key use
  first; description plus `when_to_use` is cut at 1,536 characters; many skills share a listing budget of
  1% of the context window (low-use skills lose descriptions first). Field names must match exactly or
  they are silently ignored. Angle brackets in a description display as `&lt;`/`&gt;`.
- Keep `SKILL.md` under 500 lines; move detail into supporting files linked from it. Once loaded, a skill
  stays in context, so keep the body concise; after compaction only the start is kept, so put the key
  instructions first.
- `disable-model-invocation: true` for side-effect workflows; `user-invocable: false` for background
  knowledge; `allowed-tools`, `context: fork`, `paths`, `hooks`, `model`, `effort` are available.
  A rule that must hold every time belongs in a hook (can live in the skill's `hooks` frontmatter).
- `claude plugin validate .claude/skills` finds frontmatter that doesn't parse; `/skill-doctor` finds
  unused skills; `skill-creator` runs evals. A project skill named `verify` or `simplify` is run before
  each commit by the built-in commit instructions (not for docs or tests).

**What we do:** 13 project skills in `.claude/skills/`. Checked: frontmatter validates
(`claude plugin validate .claude/skills` passed), every description is under 830 characters, none holds
angle brackets, and none clashes with reserved names (`synced`, `anthropic-skills*`, `ship`/`ship-local`/`steward`).
2026-12-30 updates noted: MCP server skills are GA (their local frontmatter and `!` commands are ignored),
compaction re-attaches up to 5,000 tokens per skill / 25,000 total, `PreToolUse` skips `!` shell injections
(use `PreSkillShellCommand`), and new frontmatter includes `disallowed-tools`, `background`, `shell`, `arguments`.
Only `emil-design-eng` (674 lines) is over 500; it is a third-party skill we vendor unchanged (MIT license
file kept), see Q10. Not done: `/skill-doctor`, and `paths` scoping for the design skills (optional, would
change when they load).

## 4. Create custom subagents

**Headings:** Built-in subagents; Quickstart; Configure subagents (scope, files, frontmatter reference,
model, effort, capabilities and tools, hooks); Work with subagents (automatic delegation, explicit
invocation, foreground/background, common patterns, subagents vs main conversation, nesting, concurrent
limit, context, subagent names); Fork the current conversation (observe and steer running forks, how forks
differ, turn fork mode off); Example subagents.

**Summary:** only `name` and `description` are required; the description drives automatic delegation (startup
warns if combined custom descriptions exceed 15,000 tokens); the body is the whole system prompt. Give each
agent only the tools it needs (a read-only reviewer gets `Read, Grep, Glob`; omitting `Agent` stops nesting,
which otherwise goes up to 3 layers); `model: haiku` for simple jobs; `isolation: worktree` for an isolated
copy. Custom subagents start in the background by default while fork mode is on, and the concurrent cap is
64 (32 with ≤4 GB RAM). New frontmatter includes `omitClaudeMd`, `autoCompactWindow`, `background`, `memory`,
`initialPrompt`; project subagent hooks need exact-folder trust; `claude plugin validate .claude/agents` checks
frontmatter. Claude Code watches `.claude/agents/` and picks up edits within seconds.

**What we do:** one agent, `spec-checker`, read-only by design (`Read, Grep, Glob, Bash`; Bash is needed
for git diffs, so "never edit" is an instruction there, not enforced; omits `Agent`, so no nesting), with a clear "use after tests pass" description. The same
checklist exists as the `spec-check` skill because background workers cannot start subagents; both files
say to keep them identical. Open: Q6.

## 5. Automate actions with hooks (guide) and 6. Hooks reference

**Headings (guide):** Set up your first hook; What you can automate (notifications, auto-format, block
edits to protected files, re-inject context after compaction, audit config changes, reload environment,
auto-approve prompts); How hooks work; Hooks and permission modes; Prompt-based, agent-based and HTTP hooks;
Limitations and troubleshooting (hook not firing, hook error in output, `/hooks` shows none, check what a
hook did, Stop hook block cap, JSON has no effect). **Reference headings:** Hook lifecycle; Configuration;
Hook input and output; Hook events (including `Setup`, `UserPromptExpansion`, `PreSkillShellCommand`,
`MessageDisplay`, `PostToolBatch`, `PermissionDenied`, `TaskCreated`, `StopFailure`, `Interrupt`,
`DirectoryAdded`, `PreModelSwitch`, `PostModelSwitch`, `Elicitation`, `ElicitationResult`); Prompt-based hooks;
Agent-based hooks; Run hooks in the background; Security considerations; Windows PowerShell tool; Debug hooks.

**Summary:** command hooks talk through stdin JSON, stdout, stderr and exit codes; exit code 2 blocks and
sends stderr back to Claude. `PreToolUse` runs before permission checks and a `deny` holds in every mode;
skill/command/subagent hooks cannot `"allow"` in auto mode. `Bash` and `Bash|PowerShell` matchers also cover
`Monitor` tool commands. Page 6 now prefers **exec form** (`"command": "node", "args": ["${CLAUDE_PROJECT_DIR}/..."]`)
for path placeholders and warns that shell-form `$CLAUDE_PROJECT_DIR` expands to `$null` on Windows when the
shell falls back to PowerShell without Git Bash. New options include `if` permission-rule filters, `asyncRewake`,
and `onFailure: "block"` on `command`/`http`/`mcp_tool`. Default command timeout is 10 minutes (shorter on
`UserPromptSubmit`/`Interrupt`/`PreModelSwitch`/`PostModelSwitch` at 30s and `MessageDisplay` at 10s). Security
practices: validate input, quote shell variables (or use exec form), block path traversal, use absolute paths,
skip sensitive files. `/hooks` lists hooks; `--debug-file` logs them.

**What we do:** Followed: our three hooks use exec form (`"command": "node"`, `"args": ["${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs", "<mode>"]`, applied 2026-12-30 per owner approval of Q15), exit 2 with a stderr reason (`bash` and `typecheck`; `risky` only adds a reminder and exits 0), set explicit timeouts (10 s, 10 s, 60 s), parse stdin defensively, cover `Bash|PowerShell` (and therefore `Monitor`), and keep decision logic in pure, unit-tested functions (`scripts/claude-hooks.test.ts`, including end-to-end exec-form spawn checks on Windows). One deliberate difference: a hook that cannot read its input exits 0 (fails open) so a hook bug never blocks all work (Q11 covers `onFailure: "block"`). `risky` and `typecheck` work on the copy of the project that holds the edited file, main folder or worktree (Q19, applied 2027-01-01). They find it from the file's own path and `git worktree list`, not from the `cwd` field the page suggests, because `cwd` also follows `cd` into a subfolder.

## 7. Settings files and precedence

**Headings:** Settings files and who they affect; Change a setting; Settings precedence (lists merge;
exceptions to managed settings precedence); Troubleshoot a setting that doesn't apply; Settings in cloud sessions.

**Summary:** commit `.claude/settings.json` so everyone gets the same permissions, hooks and plugins;
personal overrides go in `.claude/settings.local.json` (kept at the main git root across worktrees except on
Windows, where it stays per directory/worktree; gitignore it if created by hand). Precedence: managed, then
command line, local, project, user; list settings merge, and restrictive lower-scope keys can win over managed
settings for specific safeguards. `permissions.defaultMode` values `auto`/`bypassPermissions` and telemetry
env vars are ignored in project/local settings. Multi-repo cloud sessions read only `enabledPlugins` and
`extraKnownMarketplaces`; cloud threads in Projects ignore `.claude/settings.json` permissions/hooks/`env`.

**What we do:** Followed: shared hooks, deny rules and plugin list are committed, so local
sessions and cloud sessions on this one repository match (`CLAUDE.md` "Claude Code setup" section and the
plugins rule). Cloud threads in a Project and multi-repo cloud sessions do not get our hooks or deny rules. Note from 2.1.349: on a fresh
machine, uninstalled plugins in `enabledPlugins` + `extraKnownMarketplaces` need installing or `/reload-plugins`.
Gap fixed earlier: `.claude/settings.local.json` added to `.gitignore`.

## 8. Configure permissions

**Headings:** Permission system; Manage permissions; Permission modes; Permission rule syntax (match by
input parameter, tool name wildcards); Tool-specific rules (Bash, Read and Edit, WebFetch, MCP, Agent, Cd);
Precedence among rules, hooks, and mods; Extend permissions with hooks (hook approvals in plan/auto mode);
Working directories (block file-tool reads/writes outside working directories, move session); Sandboxing;
Managed settings; Settings precedence; Project allow rules and workspace trust (local settings trust, what
runs before trust); Example configurations.

**Summary:** rules are `allow`, `ask`, `deny`, checked deny first; specifiers, wildcards and per-parameter
rules (`Tool(param:value)` and `mcp__server__tool(param:value)`) narrow a rule; use `Read(path)` and
`Edit(path)` (`Write`/`Glob`/`Grep` path rules don't match, and `.claudeignore` has no effect); `Read` deny
also blocks `Edit`/`Write`, `@`-mentions, directory listings and resolved symlinks, though not arbitrary
scripts; UNC/network paths always prompt; project `allow` rules wait for workspace trust; a hook's `deny`
beats an `allow`.

**What we do:** `permissions.deny` covers the connector's local credential folders. We add no `allow` or
`ask` rules (session choices are left to each person). Any change here is excluded from automatic
changes (see the check procedure); Q5 and Q12 are the open ones.

## 9. Manage costs effectively

**Headings:** Track your costs (`/usage`, spinner token count, analyze usage patterns with `/insights`);
Manage costs for your organization; Reduce token usage (Manage context proactively; Choose the right model;
Reduce MCP server overhead; Code intelligence plugins; Offload processing to hooks and skills; Move
instructions from CLAUDE.md to skills; Adjust extended thinking; Delegate verbose operations to subagents;
Agent team costs; Write specific prompts; Work efficiently on complex tasks); Background token usage; Why
usage climbs in a long session.

**Summary:** `/clear` between tasks; add a `# Compact instructions` section to CLAUDE.md or run `/compact`
with a focus; **start with Opus for most coding** and switch to Sonnet for lighter, well-scoped tasks (reversing
earlier Sonnet-first guidance), Haiku for simple subagents; prefer CLI tools over MCP and turn off unused
servers; consider code-intelligence (LSP) plugins for typed languages; hooks can pre-filter noisy output; move
specialized instructions from CLAUDE.md to skills; agent teams cost about 7x; `/usage` now shows main prompt
cache stats and `f` quick-fixes, and `/insights` generates a workflow HTML report over up to 200 local sessions.

**What we do:** Followed: workflows live in skills (`finish-step`, `crew`, `check-pr`), `gh` instead of
MCP, review level matched to risk (rule 10) to keep token use down, `"typescript-lsp@claude-plugins-official": true`
is enabled in `.claude/settings.json` (applied 2026-12-30 per Q18, with `typescript-language-server` installed
globally), and the crew already uses default/Opus for high-risk work and Sonnet for well-scoped low-risk jobs.
Gap fixed earlier: the "When compacting" section. The rest are per-session habits, not repo files.

## 10. Common workflows

**Headings:** Prompt recipes (understand a codebase; fix bugs; refactor; work with tests; create pull
requests; documentation; images; reference files; run on a schedule; ask about capabilities); Resume
previous conversations (`claude --from-pr`); Run parallel sessions with worktrees; Plan before editing;
Delegate research to subagents; Pipe Claude into scripts.

**Summary:** recipes for everyday tasks; one worktree per parallel session; plan mode
(`--permission-mode plan` or `Shift+Tab`) for changes you want to review before edits; delegate wide
exploration to a subagent. Note: `@`-mentions bypass `PreToolUse` hooks (use `Read` deny rules, or
`CLAUDE_CODE_DISABLE_FILE_MENTIONS=1`, to block sensitive paths).

**What we do:** Followed: worktree per job (crew skill), tests-first bug fixes (rule 3), PRs through
`finish-step`, and our connector credentials use `Read` deny rules (so `@`-mentions cannot read them).

## 11. Orchestrate teams of Claude Code sessions (agent teams)

**Summary:** experimental, off by default (`CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1`). A lead coordinates
teammates (can reuse `.claude/agents/` definitions), 5m cache TTL by default, ~7x tokens in plan mode, and
no worktree isolation between teammates.

**What we do:** not adopted (see note near the top); our crew uses isolated worktrees per worker.

## 12. Keep Claude working toward a goal (`/goal`)

**Summary:** wraps a session-scoped prompt `Stop` hook evaluated by `ANTHROPIC_DEFAULT_HAIKU_MODEL` (needs
workspace trust and hooks enabled; goal text limit raised to 8,000 chars in 2.1.354). Defers during
background work with periodic check-ins and retries transient errors.

**What we do:** per-session tool, no repo setup needed.

## 13. Use Claude Code in the cloud (Claude Code on the web)

**Summary:** runs sessions in cloud containers or against a local folder via Desktop Remote Control (rolling
out to x64 Windows, unsandboxed); adds `/big-bets` (beta) and `permissions.deny: ["SearchPlugins",
"SuggestPluginInstall"]` to disable plugin suggestions. Caveat: local-bundle uploads on native Windows
include uncommitted tracked files as-is.

**What we do:** followed; cloud crew sessions follow `CLAUDE.md` rule 9 and the REST GitHub routes in
`crew/SKILL.md`. No secrets are tracked in the repo.

## 14. How Claude Code uses prompt caching

**Summary:** changing effort keeps the prompt cache on Opus 5.5+/Sonnet 5.5+/Haiku 5.5 (default on
subscriptions/API). Default TTLs: 1h for main conversation on subscriptions (5m on API/cloud/credits), 5m for
subagents/forks/compaction; configurable via `promptCacheTtl` / `subagentPromptCacheTtl`.

**What we do:** no repo change needed; confirms adjusting effort mid-session does not bust cache.

## 15. Explore the context window

**Summary:** explains what stays vs reloads across compaction: root `CLAUDE.md` is re-read, up to 5
recently modified file paths survive (2.1.345+), and `/autocompact <tokens>` tunes the threshold; **path-scoped
`.claude/rules/` and nested `CLAUDE.md` do not survive compaction automatically** (reload only on demand).

**What we do:** reinforces **Q2** (keep core rules in root `CLAUDE.md` instead of splitting into path-scoped
`.claude/rules/`).

## 16. Run agents in parallel

**Headings:** Choose an approach; Check on running work; Learn more.

**Summary:** Claude Code has five ways to do several tasks at once: subagents (side tasks that return a
summary), agent view (`claude agents`, background sessions, research preview), agent teams (a lead
coordinating teammates; experimental, off by default), projects (threads at claude.ai/code, public beta) and
dynamic workflows (a script that runs many subagents and cross-checks them). Three tools support them:
worktrees (a separate checkout per session), cross-session messaging, and `/batch` (one large change split
into 5 to 30 worktree-isolated subagents). Choose by who coordinates, whether workers must talk, and
whether they touch the same files (then use worktrees; agent teams do not isolate teammates in worktrees).
Running several sessions at once multiplies token usage. `/tasks` and `/workflows` show running work.

**What we do:** the crew is our own coordinator plus background workers, each in its own worktree (rule 9,
`crew` skill), which is the "you dispatch independent tasks and step in when one needs you" shape. Agent
teams are not adopted (see the note near the top). Agent view, projects and dynamic workflows are options the
page lists, not advice, and none is used; nothing on the page says we must.

## 17. Run parallel sessions with worktrees

**Headings:** Start Claude in a worktree (Set up the worktree environment; Ask Claude to create a worktree);
Clean up worktrees; Resume a worktree session; How Claude Code enforces isolation; Isolate subagents with
worktrees; Customize worktree creation (base branch, branch from a pull request, copy gitignored files,
reuse a name, replace creation with a hook); What worktrees share with the main checkout; Manage worktrees
manually; Non-git version control; Troubleshooting.

**Summary:** `claude --worktree <name>` makes `.claude/worktrees/<name>/` on a new branch; add
`.claude/worktrees/` to `.gitignore`. A worktree is a fresh checkout, so install dependencies in it; a
`.worktreeinclude` file (gitignore syntax) copies gitignored files such as `.env` in. An unnamed session in a
clean worktree is removed on exit; one with work asks first. A session isolated in a worktree has edits,
working directory, `git -C` redirects and git command shapes aimed at the main checkout refused. A custom
subagent can set `isolation: worktree`. Worktrees share the `.git` directory, project-scope plugins and
saved "don't ask again" permission rules. After `EnterWorktree`, `${CLAUDE_PROJECT_DIR}` still points at the
project root, so hook commands run the main checkout's script; the hook's `cwd` field is the worktree.

**What we do:** followed. One worktree per job, each on its own test ports; `.claude/worktrees/` is already
in `.gitignore`; the worker rules say "never touch the project folder, only your worktree", which matches the
isolation checks. No `.worktreeinclude` is needed (nothing gitignored is required to build), and workers run
`node scripts/deps.mjs` first (`CLAUDE.md` Commands, keeping the linked `node_modules` while lockfiles match;
Page 17 explicitly confirms Windows worktree removal deletes only the junction/symlink, never the target).
The crew removes a worker's worktree once its pull request is merged. Per owner approval of **Q17**
(2026-12-30), `.claude/settings.json` sets `"worktree": { "baseRef": "head" }` so direct `claude -w` and
subagent worktrees branch from local `HEAD` (`build/v1`) instead of `origin/HEAD` (`main`).
Our hooks use exec form with `${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs`, which per the page runs the
project root's copy even from inside a worktree (only when the session moved there with `EnterWorktree`), so
an edit to the hook script in a worktree does not run there until it lands in the main checkout. That part is
fine. The page also says to read the worktree's path from the hook's `cwd` field; since **Q19** (2027-01-01) our
`risky` and `typecheck` hooks find the worktree from the edited file's path instead (page 6 says why).

## 18. Review locally with `/code-review`

**Headings:** Choose what to review; What the review reads and edits; How findings are reported (Show nits
and pre-existing bugs); Tune effort and arguments; Run in the foreground; Let Claude start the review;
Escalate to ultrareview; Measure reviews with `/eval-builder`; Change or build on the review.

**Summary:** `/code-review` (`/review`) runs as a background subagent in terminal sessions and checks your
branch's changes for correctness bugs; follows `CLAUDE.md` and the root `REVIEW.md` from `origin`'s default
branch (`main`, as of last fetch, v2.1.333+; subdirectory `REVIEW.md` from v2.1.334+). Below `max` effort on
Opus 5.5+, nits and pre-existing bugs are hidden by default unless flagged as `security` or `review-md` (or
with `--include-nits` / `--include-pre-existing`). On Opus 5 at `medium`/`high` effort with no target, it
compares against your branch's upstream (skipping already-pushed commits) unless given an explicit target
such as `build/v1...my-branch` or a PR number.

**What we do:** Followed: `CLAUDE.md` rule 10 and `/finish-step` match the review effort (`low`/`medium`/`high`)
to risk, root `REVIEW.md` is live on `main` (published 2026-12-30), and the crew coordinator passes an
explicit PR number. `/check-pr` says to review "the pull request" and `/finish-step` names no target; that is
fine on Opus 5.5 and later, where no target means the whole branch (only Opus 5 skips pushed commits).

## 19. Customize Code Review (`REVIEW.md`)

**Headings:** Use `CLAUDE.md` or `AGENTS.md` for project-wide rules; Use `REVIEW.md` for review-only rules
(When a subdirectory `REVIEW.md` doesn't apply; Example `REVIEW.md`; Choose what to write; Include other
files; Include a skill file).

**Summary:** Keep project-wide rules in `CLAUDE.md` and review-only calibration in root `REVIEW.md` (what
counts as Important, nit caps, paths/categories to skip, always-check rules). Supports `@file` includes at
repo root and `@.claude/skills/<folder>/SKILL.md` (up to 8 files, 150 KB combined, ≤ 64 Markdown links, only
when read from a protected default branch). Subdirectory `REVIEW.md` files under test/example/generated/vendor
folders are skipped.

**What we do:** Followed: root `REVIEW.md` is concise, defines what matters most here (saved-board safety,
untrusted loaded data, security, files to skip), and uses no `@` includes (so it works cleanly regardless of
branch protection details).

## 20. Catch security issues as Claude writes code (`security-guidance`)

**Headings:** Prerequisites; Install the plugin; What the plugin checks (per edit, end of turn, commit/push);
Add your own rules (`.claude/claude-security-guidance.md`, `.claude/security-patterns.yaml`); Usage cost;
Disable or uninstall; How the plugin integrates; How this fits with other security tools; Troubleshooting.

**Summary:** Runs automatically at three layers: free per-edit pattern match (`eval`, `innerHTML`,
`dangerouslySetInnerHTML`, `.github/workflows/`), background end-of-turn Opus diff review, and deeper agentic
commit/push review (needs Python 3.10+ for agentic commit review; each machine must run
`claude plugin install security-guidance@claude-plugins-official --scope project` once per clone). Advisory
only (never blocks writes), extensible via optional `.claude/claude-security-guidance.md` and
`.claude/security-patterns.yaml`.

**What we do:** Followed: `"security-guidance@claude-plugins-official": true` is enabled in `.claude/settings.json`
alongside our hard hooks and `/finish-step` step 4 security check. No custom `.claude/claude-security-guidance.md`
needed yet (`REVIEW.md` and `CLAUDE.md` already cover our threat model).

## 21. Choose a permission mode

**Headings:** Available modes (`default`/`manual`, `acceptEdits`, `plan`, `auto`, `dontAsk`, `bypassPermissions`);
Common setups; Which mode a session starts in; Switch permission modes (`Shift+Tab`); Protected paths;
Critical paths.

**Summary:** `auto` is the built-in starting permission mode for interactive terminal and VS Code sessions
(v2.1.283+), while `claude -p` and Agent SDK runs start in `default` (Manual). Project `.claude/settings.json`
cannot set `defaultMode` to `auto` or `bypassPermissions`. Deny rules hold in every mode, and certain actions
(ask rules, critical-path `rm`, flagged PowerShell commands) are never auto-approved.

**What we do:** Followed: `.claude/settings.json` sets no `defaultMode` (leaving mode choice to each person/session)
and relies on `permissions.deny` + `PreToolUse` hooks for hard boundaries that hold in every mode.

## 22. Security

**Headings:** How we approach security (Security foundation; Permission-based architecture; Built-in protections;
User responsibility); Protect against prompt injection (Core protections; Privacy safeguards; Additional
safeguards); MCP security; IDE security; Cloud execution security; Security best practices (Working with
sensitive code; Team security; Reporting security issues); Related resources.

**Summary:** the person stays responsible for reviewing code and commands. For untrusted content: review
suggested commands, avoid piping it straight to Claude, verify changes to critical files, run scripts in a
virtual machine, and report odd behavior with `/feedback`. On Windows, don't enable WebDAV or let Claude reach
`\\*` paths. Use MCP servers you wrote or trust: Anthropic checks connectors against listing criteria but does
not security-audit them. Cloud sessions run in an isolated machine with limited network access, and the GitHub
proxy refuses branch deletions and pushes of anything but a branch. For sensitive code: project permission
settings, a sandbox or dev container for more isolation, and a regular look at `/permissions`. For teams: managed
settings, approved permissions shared in version control, usage monitoring, and `ConfigChange` hooks.

**What we do:** Followed for what fits one owner and a public repo: permissions and hooks are shared in
`.claude/settings.json`, code changes are reviewed (`CLAUDE.md` rule 10), `/finish-step` step 4 runs a security
check for outside data, sign-in and sharing, the `risky` hook flags critical files, and messages from workers or
other sessions count as information, not orders (crew skill). Not used: a sandbox or dev container on the
owner's computer (cloud sessions are already isolated), and managed settings, monitoring and `ConfigChange`
hooks (for organizations). Can't be seen from the repo: whether WebDAV is on in Windows, which MCP servers the
owner has connected, and when `/permissions` was last looked through.

---

## Questions for the owner (not applied; each has a recommendation)

- **Q1. Trim "Code layout" in `CLAUDE.md`?** Answered "Shrink it" (2026-10-29): now three rules and
  no folder list (PR claude-md-layout). Page 1 ("What you can stop doing", "Keep CLAUDE.md short")
  and page 2 (`/doctor` cuts directory layouts) say Claude finds file layout itself. Recommend: shrink
  it to the few non-obvious rules (`src/model/` has no React or DOM; components never hold geometry or
  rules logic; the store is the only way to change board data) and drop the folder list. The owner just
  trimmed `CLAUDE.md` and kept this section, so this is the owner's call.
- **Q2. Move UI-only rules into `.claude/rules/ui.md` with a `paths:` filter** (rule 6 look, rule 7
  keyboard, rule 12 design and motion)? Recommend: not yet. `CLAUDE.md` is small (70 lines), a path-scoped
  rule would not load while planning or reviewing without opening a UI file, and Page 15 confirms path-scoped
  rules do not survive compaction automatically.
- **Q3. Make `crew` and `check-pr` manual-only (`disable-model-invocation: true`)?** The page does this
  for skills with side effects. Recommend: no. `crew` is meant to start when the owner says "crew: ...",
  and workers call `finish-step`, which manual-only would block. `check-pr` only reads and reports.
- **Q4. Add a `Stop` hook that runs `npm run typecheck`?** Recommend: no. The `typecheck` hook already
  runs after every `.ts`/`.tsx` edit and rule 3 plus CI cover the full tests; a second check at the end of
  every reply adds delay and the risk of a stop loop for little gain. It changes how every session ends,
  so it is the owner's call.
- **Q5. Add `deny` rules for `.env*` and `secrets/`?** Recommend: no for now. `.env.production` is
  committed and holds only public client IDs, and the repo has no other secret files. Revisit if a real
  secret file ever appears locally. Excluded from automatic changes: it is a permissions change.
- **Q6. Set `model: sonnet` (or similar) on `spec-checker` to save tokens?** Recommend: leave it. The
  check needs judgment against the spec, and the page suggests a smaller model only for simple lookups.
- **Q7. Do crew workers run with a turn or spend cap?** Page 1 asks "what stops it?". The repo shows
  none. Recommend: the coordinator sets a generous cap when it starts a worker, and the owner sets a
  spend limit in their Claude account, if not already set. Nothing in the repo needs to change.
- **Q8. Is `main` protected by a GitHub branch rule that scheduled or cloud tasks cannot bypass?**
  Page 1 recommends it for unattended runs. Cannot be seen from the repo; check Settings, Branches on
  GitHub. Recommend: protect `main` and require the "All tests" check on pull requests into `build/v1`
  (rule 9 says merging is blocked until it passes, so this may already be on). The coordinator pushes
  `build/v1` and `main` directly by design, so the rule must allow it. Needs a change outside the code.
- **Q9. Run `/doctor prompt-audit` once** in a local interactive session and look at what it proposes
  for `CLAUDE.md`, the skills and the agent. It needs Claude Code 2.1.283 or later (2.1.325 is
  installed here) and an interactive session, which a background worker does not have. Recommend: yes,
  once, by the coordinator after this lands.
- **Q10. Shorten the vendored `emil-design-eng` skill (674 lines; the page says keep skills under 500)?**
  Recommend: no. It is Emil Kowalski's text under his license, chosen by the owner (rule 12); trimming
  it means maintaining our own fork.
- **Q11. Make the `bash` guard fail closed (`onFailure: "block"`)?** Page 1 suggests it for hooks that
  protect something. Recommend: no. If the guard script crashed or timed out, every Bash command for
  every worker would stop. It changes how pushing is protected, so it is excluded from automatic
  changes either way.
- **Q12. Add an `ask` rule for `git push *`?** Page 1 shows it as an example. Recommend: no. The guard
  hook already refuses pushes to `build/v1` and `main` for everyone but the coordinator, and workers
  must push their own branches without being asked. Excluded: it changes how pushing works.
- **Q13. Should the `bash` guard also cover the PowerShell tool?** The hooks reference (matcher
  `Bash|PowerShell`, and "wherever the PowerShell tool is enabled, Claude treats PowerShell as the primary
  shell" on Windows) means that on the owner's Windows computer, commands may run through PowerShell, which
  our `matcher: "Bash"` hook never sees, so the `pkill`, force-push and push-to-`main`/`build/v1` guard
  would not run there. Recommend: yes, change the matcher to `Bash|PowerShell` (the guard reads
  `tool_input.command` either way), and check once on Windows that a refused push is refused. **Owner
  answer 2026-11-16: watch both. Applied & verified 2026-12-30:** the matcher is `Bash|PowerShell`, hooks
  use exec form (Q15), and `scripts/claude-hooks.test.ts` verifies the hook end-to-end on Windows (refused
  PowerShell `git push origin main` exits 2).
- **Q14. Will `/security-review` stall crew workers?** Since 2.1.323 Claude Code asks before it runs
  `/security-review` (outside auto and bypass modes). `finish-step` step 4 runs it for risky changes, and a
  background worker has nobody to answer. Not yet seen to happen. Recommend: do nothing now; if a worker
  ever reports it blocked, add `Skill(security-review)` to `permissions.allow` then. Excluded from
  automatic changes: it is a permissions change. **Owner answer 2026-11-16: wait and see.** Nothing
  changed; revisit only if a worker is seen stuck on it.
- **Q15. Switch the three hooks in `.claude/settings.json` from shell form (`node "$CLAUDE_PROJECT_DIR/..."`)
  to exec form (`"command": "node", "args": ["${CLAUDE_PROJECT_DIR}/scripts/claude-hooks.mjs", "<mode>"]`)?**
  Page 6 now prefers exec form for path placeholders and warns that shell-form `$CLAUDE_PROJECT_DIR` expands
  to `$null` on Windows if the shell falls back to PowerShell without Git Bash. Recommend: **yes** — switch
  all three hooks to exec form and verify once on Windows (pairs with Q13). Excluded from automatic changes:
  touches `.claude/settings.json` and the push guard. **Owner answer 2026-12-30: yes. Applied:** all three
  hooks in `.claude/settings.json` now use exec form, verified by unit and end-to-end spawn tests in
  `scripts/claude-hooks.test.ts`.
- **Q16. Add four relevant pages from `llms.txt` to the tracked table?** (`code-review-local.md`,
  `code-review-customize.md`, `security-guidance.md`, `permission-modes.md` — covering `/code-review`,
  `REVIEW.md`, our enabled `security-guidance` plugin, and auto-mode defaults). Recommend: **yes** for those
  four; skip unused/enterprise pages. **Owner answer 2026-12-30: yes. Applied:** added as pages 18 to 21
  with fingerprints and summaries above.
- **Q17. Set `worktree.baseRef` in `.claude/settings.json`?** Page 17 notes new `claude -w` worktrees default
  to `"fresh"` (`origin/HEAD`), which is `main` here rather than `build/v1`. Recommend: **leave unset** if
  worktrees are always created by the crew script (`origin/build/v1`), or set `"head"` if `claude -w` is run
  directly while `origin/HEAD` lags `build/v1`. Excluded from automatic changes: touches `.claude/settings.json`.
  **Owner answer 2026-12-30: yes. Applied:** `"worktree": { "baseRef": "head" }` added to `.claude/settings.json`.
- **Q18. Add a TypeScript code-intelligence (LSP) plugin to `.claude/settings.json`?** Pages 1, 9 and 10
  recommend LSP plugins for typed languages. Recommend: **skip for now** — the codebase is small and our
  `PostToolUse` typecheck hook already catches type errors; revisit if `/usage` shows heavy read/search spend.
  **Owner answer 2026-12-30: yes. Applied:** `"typescript-lsp@claude-plugins-official": true` added to
  `.claude/settings.json`, and `typescript-language-server` + `typescript` installed globally on the Windows PC
  (verified via `scripts/claude-hooks.test.ts`).
- **Q19. Make the `typecheck` and `risky` hooks follow the worktree?** Pages 6 and 17 say that when Claude
  enters a worktree during a session, or a desktop-app session starts in one, `${CLAUDE_PROJECT_DIR}` stays on
  the main folder and the worktree's path arrives in the hook's `cwd` field. `scripts/claude-hooks.mjs` never
  reads `cwd`. Reproduced 2027-01-01 by feeding the script such an edit of `src/model/history.ts`: no high-risk reminder.
  From the code, `typecheck` would also check the main folder instead of the edited copy. The push guard is not affected, and
  GitHub's "All tests" still type-checks every pull request. Recommend: **yes**, tests first, using the
  worktree's path for those two hooks only, and correct the reminder's old "waits for the owner" wording.
  **Owner answer 2027-01-01: yes. Applied:** both hooks use the copy that holds the edited file, and the reminder
  says the crew coordinator merges after `/check-pr`. The push guard is unchanged. Checked with real worktrees,
  inside and beside the main folder, in `scripts/claude-hooks.test.ts`.
- **Q20. Track the Security page too?** (`https://code.claude.com/docs/en/security.md`, which has a "Security best
  practices" section and advice on untrusted content). Recommend: **yes**; it is short, and it costs one more
  fetch per check. **Owner answer 2027-01-01: yes. Applied:** added as page 22.
