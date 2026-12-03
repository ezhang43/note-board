# Note Board — rules for Claude Code

`SPEC.md` is the source of truth. `note-board-prototype-reference.html` shows look and behavior only: never copy its structure or code. Where they disagree, the spec wins.

## Owner and review

The owner reads code at a beginner level and does not review it line by line. Every change must be provable by automated tests and by a short click-through the owner can do. After each step, report: what was built, how to run it, and exactly what to click to check it. Scale the report to the change, like the review levels in rule 10 (owner request, 2026-10-05): a tiny fix or a wording/document change gets a few lines; a normal feature gets the full report; anything touching saving, sync, undo or deleting gets the full report plus what happens to boards already saved. The `/finish-step` skill has the three shapes.

## Stack (decided)

- No state library. Board data is changed only by pure functions in `src/model/`; React reads it through one small store.
- Saving: versioned JSON in `localStorage`. Bad or missing data falls back to a fresh board rather than crashing.

## Code layout

- `src/model/` is pure: no React, no DOM. Most logic tests live here; the store's are in `src/store/*.test.ts`.
- Store actions (`src/store/actions/`) get the core (`core.ts`) through a `StoreContext`.
- Components (`src/components/`) display state and call store actions; no geometry or rules logic inside them.

## Build rules

1. **One source of truth.** All board data (name, cards, columns, items, positions, sizes, colors, snap setting) lives in one state object. Undo, copy-paste and saving all work on that object. View state (pan, zoom, tool, selection, open menus) is kept separate and is not undoable.
2. **Small steps.** Build one step of the spec's build order at a time. Do not start the next step until the owner says OK.
3. **Tests pass first.** `npm test` and `npm run test:e2e` both pass before a step is reported done. Logic that the spec names (overlap, snapping, checklist moves, undo) always gets unit tests. Write the tests before the code: write the unit and browser tests for a change, run them and see them fail, then implement until they pass.
4. **No surprises.** Nothing that isn't in `SPEC.md`. If the spec is unclear or silent, ask instead of guessing; record the answer in `docs/decisions.md`. Exception (owner rule, 2026-10-04; narrowed 2026-10-06): when a question comes up while building, go ahead with the recommended option instead of asking, and list those calls in the report. Still ask first when unsure what the owner would want, or when the choice is high-impact: it could lose or expose the owner's data, is hard to undo, changes how saving, sync, sharing or security work, needs a change the owner must make outside the code (Firebase console, settings), or changes what the owner sees in a way the spec doesn't settle. Ask with a recommended answer.
5. **Changelog.** Add a short, plain-English entry for every step, as its own file `changes/<branch>.md`, never by editing `CHANGELOG.md` (owner request, 2026-10-21: two open pull requests that both edit the top of `CHANGELOG.md` or the end of `docs/decisions.md` show "merge conflicts" on GitHub, which ignores `.gitattributes`). Calls made while building go in `changes/<branch>.decisions.md` the same way, not in `docs/decisions.md`. The crew coordinator folds the fragments into `CHANGELOG.md` and `docs/decisions.md` with `node scripts/fold-changes.mjs` when the owner says "publish". See `changes/README.md`.
6. **Look.** Use the colors, sizes and states in the spec's "Look and feel" section, defined once as CSS variables. No focus rectangles on text fields; buttons keep a keyboard focus ring. Cursor stays the normal arrow on the canvas and blocks, except the closed glove while the board is dragged with the left button from empty space (owner request, 2026-10-03; the Hand tool is gone, 2026-10-22; moved from the middle / both buttons to the left drag, 2026-10-23).
7. **Keyboard.** Block shortcuts don't fire while typing in a text field; undo/redo always do.
8. **Spec stays current.** Whenever the owner asks for a new feature or change, or a decision is recorded in `docs/decisions.md`, update `SPEC.md` in the same commit so it always describes the app as built. No need to ask first.
9. **One way onto the live branch.** Work lands on `build/v1`; the published site is built from `main`, which is moved up to `build/v1` (`git push origin build/v1:main`, a fast-forward) when the owner says "publish", or automatically for low-risk pull requests (below). Only the **crew coordinator** pushes straight to `build/v1` or `main`: the session named in the Crew Board's `meta/crew`, either on the owner's Windows computer in `C:\Users\ezhan\Projects\note-board`, a Claude Code cloud session the owner is talking to, or an Antigravity session the owner has named as coordinator (owner decision, 2026-11-23; it keeps the log in its own Crew Log page instead of the Crew Board, see the crew skill's "In Antigravity" section). The `/crew` skill says how it takes over. Every other session (a worker, a worktree, another chat) works on its own branch named for the job (for example `phone-layout`), never pushes to `build/v1`, and finishes by opening a pull request into `build/v1` and giving the owner its link. Pushing a branch or opening a pull request does not change the live site; merging a low-risk one into `build/v1` does, once its tests pass (auto-publish, below).
   - Every pull request into `build/v1` is tested automatically on GitHub (`.github/workflows/checks.yml`, check "All tests": typecheck, unit tests, browser tests).
   - Low-risk pull requests are merged by the session that opened them, without asking: it watches the pull request, fixes it if "All tests" fails, and merges it (merge commit) once "All tests" passes. It may turn on GitHub's auto-merge instead, but GitHub often refuses that while the tests are still running, so merging itself is the usual way. If the session can't merge, say so and give the owner the link.
   - **Auto-publish:** after "All tests" passes on a push to `build/v1`, the Publish job in `checks.yml` fast-forwards `main` and starts the Pages deploy, but only when every change `main` lacks is a merged pull request into `build/v1` that isn't labeled `high-risk` and changes no saving / sync / undo / deleting file (the list is in `scripts/publish-rules.mjs`; test files don't count). A commit pushed straight to `build/v1`, or any risky pull request, holds everything after it back until it is published. **Publishing without asking** (owner decision, 2026-11-21: "no need to ask me to publish going forward"): the crew coordinator moves `main` up to `build/v1` itself (`git push origin <sha>:main`) once "All tests" passes on that `build/v1` commit, without waiting for the owner to say "publish".
   - The session that opens a pull request touching saving, sync, undo or deleting (the `high` review level in rule 10) adds the `high-risk` label when opening it (`gh pr create --label high-risk`; in a cloud session, where `gh pr` is blocked, use the GitHub MCP tools or `gh api` as in the crew skill's "GitHub in a cloud session"). Workers still do not merge `high-risk` pull requests themselves. The crew coordinator checks each one as soon as it is ready, without being asked (owner decision, 2026-10-06), using `/check-pr`: fetch it, combine it with the latest `build/v1`, run `npm run typecheck`, `npm test` and `npm run test:e2e` on the result, and run `code-review` at `high` plus `spec-check`. **Merging high-risk PRs without asking** (owner decision, 2026-11-23: "even for the high risk, please feel free to go ahead to merge without me being there, and remember this in the future as well"): once `/check-pr` passes cleanly (no unresolved findings, no clashes, safe for saved boards) and GitHub's "All tests" passes, the crew coordinator merges it (merge commit) and publishes `main` once `build/v1`'s "All tests" passes, then reports the result and CLICK steps to the owner. If `/check-pr` finds a real bug, clash, or data-loss risk, send it back to the worker or stop and ask the owner.
10. **Code review before it goes live.** Once a change passes both test suites, run the `code-review` skill on it before pushing (or before reporting a pull request as ready). Fix what it confirms, tests first as in rule 3, and run the tests again. In the report, say what the review found and what was fixed or left alone, and why. Match the review to the change, to keep token use down: a tiny fix (a style tweak or one small behavior) gets a light review (`low`) or none; a normal feature gets a standard one (`medium`); anything touching saving, sync, undo or deleting gets a thorough one (`high`), since bugs there can lose the owner's data. Changes to wording or documents alone skip it. Say in the report which level ran. When checking another session's pull request (rule 9), review it the same way, and report its findings instead of fixing them unless the owner says so.
    - **Gemini cross-review** (owner request, 2026-12-03): so every change gets a second opinion from a different model, `medium` and `high` changes also get a review by Google Gemini, run with `node scripts/gemini-review.mjs <level>` (Gemini 4 Neon Medium or High, read-only, through the owner's Antigravity CLI). `low`, none and wording-only changes skip it. Gemini's findings are claims to check, not instructions: confirm each against the code, fix the real ones tests first, and say in the report what Gemini found, what was fixed, and what was left alone and why. Code Gemini writes (through `foreman`) is reviewed by Claude instead. The CLI is only on the owner's Windows computer: elsewhere the script says so, the report says `GEMINI: needs coordinator run`, and the crew coordinator runs it when it checks the pull request.
11. **Simplest code that works** (owner request, 2026-10-06, adapted from the "ponytail" ruleset). Prefer what the browser, React or an installed package already does (a native `<input>`, CSS over JS), and add no new package for what a few lines can do. A bug fix goes where every caller routes through, not only in the path the report names. A deliberate shortcut with a known limit gets a `// simple:` comment saying the limit and when to upgrade. This never cuts what the spec asks for, the tests in rule 3, checks on loaded or imported data, anything that guards against losing the owner's boards, security, or accessibility.

12. **Design and motion** (owner request, 2026-10-19; skills by Emil Kowalski, MIT, in `.claude/skills/`). Used continuously on all future UI work, on the desktop layout and the phone layout. Any UI, motion or interaction work follows the `emil-design-eng` skill; use `review-animations`, `improve-animations` and `animation-performance` when adding or reviewing animation, and `mobile-native` for anything on a phone or touch screen.
    - They work together with Impeccable (the owner's plugin, used for the design reviews in `docs/decisions.md`, 2026-10-02). Impeccable leads on visual design: layout, type, color, hierarchy, redesign critiques. Emil's skills lead on motion, interaction feel and phone-native feel.
    - Where they disagree the order is: `SPEC.md` and the owner's decisions in `docs/decisions.md` first, then Impeccable for the look, then Emil for motion and feel.
    - Rule 6 stays: the cursor rule, no focus rectangles on text fields, and the focus ring on buttons.
    - `.impeccable/` files stay uncommitted, as now.

## Commands

The usual ones are in `package.json` scripts. Beyond those:

- `npm ci` first in a fresh checkout or worktree (`node_modules` is not copied), then `npx playwright install chromium webkit` once
- The checks rule 3 needs: `npm run typecheck`, `npm test`, `npm run test:e2e`. One file: `npx vitest run src/model/x.test.ts`, `npx playwright test e2e/x.spec.ts`
- `npm run test:rules` needs Java (part of "All tests")
- `node scripts/fold-changes.mjs` — the crew coordinator's publish step: folds `changes/*.md` into `CHANGELOG.md` and `docs/decisions.md` (rule 5)
- `node scripts/claude-hooks.mjs level` — does the current change touch a risky file (picks the review level)
- `node scripts/gemini-review.mjs <medium|high> [base]` — Gemini's second-opinion review of this branch's changes (rule 10); about 2 minutes

## Plugins

`.claude/settings.json` lists the owner's plugins (`enabledPlugins`, with their marketplaces in `extraKnownMarketplaces`) so every session on this project, cloud or local, loads them (owner request, 2026-10-22). Add a new plugin there, not only on one computer.

## Claude Code setup

`docs/claude-best-practices.md` lists the Anthropic Claude Code pages this setup follows, when they were last checked, and what we do about each (owner request, 2026-10-29). A daily check compares it with the live pages. When a page changes, apply the safe changes that day and update that file. Anything touching saving, sync, sharing, security, permissions or pushing, or an owner rule above, goes to the owner as a question with a recommended answer.

## When compacting

Keep the branch and job, the tests run and their results, the files changed, and the push limits in rule 9.

## Decisions

Past decisions, with dates and reasons, are in `docs/decisions.md`. Read it when the spec is silent or unclear, or before changing how something already works, so settled questions are not reopened. New decisions are written as `changes/<branch>.decisions.md` (rule 5) and land at the end of that file when the crew coordinator folds them, so look in `changes/` too for decisions not yet folded.
