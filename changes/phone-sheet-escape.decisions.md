## Escape closes the top-most thing first (2026-11-30)

- Escape closes only the top-most open thing, so with a panel open and blocks selected it takes two presses: the first closes the panel, the second clears the selection. Kept as built (weekly code review 2026-11-29, item 13); owner OK 2026-11-30 (via "fix all" on the weekly review). Recorded in SPEC.md's keyboard table.
- The Visualizer's "couldn't load" note is set only when no other note is showing, rather than through `toast()`, because `toast()` clears itself after 2.5 seconds and this note tells the person to reload the page (weekly code review item 7).
