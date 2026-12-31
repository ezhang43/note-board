## Opt-in "Copy to my BusyAnts" on public pages (2026-12-31)

- Added an **Allow visitors to copy this board** opt-in checkbox (off by default) inside the Share panel's Public page section.
- When enabled, the public read-only page shows a **Copy to my BusyAnts** button (`?copy=<pid>`, compact **Copy** on phones) that confirms with the visitor, checks their 900,000-character online limit, and clones the sanitized board with fresh IDs (and stripped completion dates) into a private board in their own BusyAnts account without touching the owner's board.
- Turning copying off hides the button live on open public pages and refuses `?copy=<pid>` requests; toggling and content pushes use Firestore transactions so multi-device toggles are preserved and offline toggles fail fast, with no changes to Firestore rules or saved board versions.
