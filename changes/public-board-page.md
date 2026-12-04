## Publish a board as a public read-only page (2026-12-04)

- A board's Share panel now has a **Public page** section for the board's owner. Pressing **Publish as a page** creates an unlisted read-only link that anyone can open without signing in.
- The public page updates live as the owner edits the board, carries `noindex, nofollow` (and `X-Robots-Tag` where the server can set it), and has no sign-in prompt or analytics.
- **Unpublish** turns the link off at once: anyone looking at it (or opening it later) sees "This page isn’t published." instead of the board, and the old link can never be reused.
- Sub-boards stay private unless published themselves: an unpublished sub-board card shows "Private board" / "Not published" and leaks no name or contents. Deleting a published board or deleting the account unpublishes it too.
- Paste the updated `firestore.rules` into the Firebase console so publishing and unpublishing work on the live site. Saved boards use the same format (no version bump).
