## Deleting a shared board: wording and the demo server (2026-12-05)

- The local demo server (`npm run dev` with `?demo-user=`) now does what the real app does when a shared board is deleted a second time after it is already gone: the second delete counts as done and takes the board off the owner's list, instead of failing.
- The spec now says exactly what happens when the connection drops while a very big shared board is being deleted: a step already being sent waits and then the delete carries on; a lost connection while it reads or turns the links off stops it with the "couldn't be deleted" note; closing the page leaves it part-closed until it is deleted again.
- Code comments in the shared-board delete now say when each known shortcut should be upgraded, and the comment on the "is it still there?" check says how it really works.
