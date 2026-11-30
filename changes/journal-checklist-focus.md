## Fix: three small checklist glitches from the weekly review (2026-11-30)

- With the Main checklist board open, Backspace on an empty item or Ctrl+Z on a new item in the Checklist panel no longer lets the board's copy of the list take the cursor.
- On the Main checklist board itself, Escape now drops the items selected in its list first; a second Escape closes the Checklist panel.
- A folded sub-checklist item with one sub-item that is moved out to the top level (Shift+Tab or a drag) now stays open, so its only sub-item does not suddenly hide.
- The Journal's cursor after undoing a note move was checked and already stays put; a test now guards it (weekly code review 2026-11-29, items 3, 10, 11, 12).
