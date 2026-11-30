## Calendar forgets the last person on sign-out (2026-11-30)

- Signing out, or another person signing in, in the same tab now closes the Google Calendar panel and forgets everything in it: the events, the search, the "Event saved" message with its Undo, and every Ctrl+Z / Ctrl+Y step. Before, the next person could see the last person's calendar, and their Ctrl+Z could send the last person's undo (even a delete of a shared invited event) to Google with the new person's access.
- Every call to Google of a change, undo or redo the last person started checks first that they are still signed in, so nothing of theirs is sent with the next person's access, even part-way through an "All events in the series" change. One that Google answers after they left shows no message and fetches nothing, and a fetch of several pages stops instead of asking for access again.
- A failed undo of the last person's no longer stops the next person's Ctrl+Z from going through.
- Disconnect calendar now also waits for queued Ctrl+Z / Ctrl+Y presses and for an "All events" save or delete still on its way, and nothing fetches by itself afterwards, so Google's window never opens without being asked. If the person signs out while it waits, it disconnects no one (never the next person's calendar).
- The sign-in screen stays as small as before: the calendar code isn't loaded with it.
