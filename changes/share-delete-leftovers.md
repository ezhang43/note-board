## Deleting a shared board: the last gaps closed (2026-12-03)

- A very big shared board (hundreds of comments or people) now reads its comments once more right before the last step and deletes what is left together with the board, so a comment the owner posts from another device meanwhile no longer stays behind where nobody can read or delete it.
- If a delete already went through but its answer was lost (or it was sent from a tab closed before), deleting the board again no longer fails with "couldn't be deleted": it sees the board is gone and just takes it off the owner's list.
- Deleting your account: if a very big shared board fails part-way, the note now says some of your data is already deleted, instead of saying nothing was.
- The spec now says what happens when the connection drops just after a delete starts: it waits on the device and goes once the connection is back.
