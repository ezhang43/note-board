## Fix: a failed shared-board delete no longer shows a false "Saved" (2026-11-30)

- If deleting a shared board failed (no connection, say), a change to it that hadn't reached the server yet could be forgotten while the note said "Saved". Such a change is now remembered and sent once the delete fails, and the note says "Saving…" until it is online (weekly code review 2026-11-29, item 8).
