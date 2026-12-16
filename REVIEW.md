# Review rules for Note Board

Read by `/code-review` (from `main`) on top of CLAUDE.md. These are review-only rules: what to look for and how to rank it. CLAUDE.md and `SPEC.md` still decide how things are built.

## Rank as Important

- **Anything that could lose or corrupt a saved board.** Saving, sync, undo, deleting, Trash and version history, and the files listed in `scripts/publish-rules.mjs`. Ask: what happens to boards already saved on this computer and in the cloud? A change to the saved format without a migration, or a load path that throws instead of falling back to a fresh board, is Important.
- **Loaded or imported data trusted as-is.** Saved JSON, backups, pasted content, shared boards and anything from Firestore are untrusted input: each field is checked before use.
- **Security.** Links stay limited to http and https (`src/model/links.ts`); text is shown with `textContent`, never `innerHTML` or `dangerouslySetInnerHTML`; a change to `firestore.rules` that widens who can read or write; keys or tokens written into the code.
- **Logic `SPEC.md` names without a unit test.** Overlap, snapping, checklist moves and undo always get unit tests (CLAUDE.md rule 3).

## Leave alone

- A `// simple:` comment marks a deliberate shortcut with a known limit (CLAUDE.md rule 11). Flag it only if the limit it names has now been reached.
- View state (pan, zoom, tool, selection, open menus) is meant to stay out of undo and saving.

## Skip these files

`package-lock.json`, `CHANGELOG.md`, `docs/decisions.md`, `changes/*.md` and `note-board-prototype-reference.html`.

## How to report

- Every claim about behavior gives `file:line`.
- The owner reads code at a beginner level: say what a user would see go wrong, in plain words, before the technical cause.
