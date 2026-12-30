## Opt-in "Copy to my BusyAnts" on public pages (2026-12-31)

- Added an **Allow visitors to copy this board** opt-in checkbox (off by default) inside the Share panel's Public page section.
- When enabled, the public read-only page shows a **Copy to my BusyAnts** button (`?copy=<pid>`) that clones the sanitized board with fresh IDs into a private board in the visitor's own BusyAnts account without touching the owner's board.
- Turning copying off hides the button live on open public pages and refuses `?copy=<pid>` requests; requires no changes to Firestore rules or saved board versions.
