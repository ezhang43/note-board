## Moving a one-sub-item parent to the top level drops its saved fold (2026-11-30)

- An item that moves from a nested spot to the top level (Shift+Tab, or a drag) with fewer than 2 sub-items loses its saved fold. Why: a top-level parent can fold with 1 sub-item but a nested one needs 2, so the old saved fold suddenly hid the sub-item (weekly code review 2026-11-29, item 11, approved by the owner 2026-11-30; SPEC.md and decisions were silent on this). The two store tests that expected the re-fold were updated. A nested item dropped at another nested spot keeps its saved fold.
- The Journal item 3 (focus lost after undoing a note move) did not reproduce in the browser, so no Journal code was changed; a test was added as a guard.
