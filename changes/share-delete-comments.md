## Deleting a shared board never loses its comments half-way (2026-11-30)

- Deleting a shared board now removes it, its people, its links and its comments in one step. If that fails, nothing is deleted: the board stays shared with every comment, and deleting it again finishes it. Before, the comments went first, so a failure after that left the board still shared with its comments gone.
- A shared board too big for one step (hundreds of comments or people) is first closed: every link off and everyone else taken off it. Only then do its comments go, so a failure part-way leaves it seen by its owner alone, and deleting it again finishes it.
- Without a connection, deleting a shared board now says at once that it couldn't be deleted, instead of waiting.
