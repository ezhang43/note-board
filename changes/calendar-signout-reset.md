## Calendar forgets the last person on sign-out (2026-11-30)

- Signing out, or another person signing in, in the same tab now closes the Google Calendar panel and forgets everything in it: the events, the search, the "Event saved" message with its Undo, and every Ctrl+Z / Ctrl+Y step. Before, the next person could see the last person's calendar, and their Ctrl+Z could send the last person's undo (even a delete of a shared invited event) to Google with the new person's access.
- A change, undo or redo the last person started that Google answers after they left shows no message and fetches nothing, and a fetch of several pages stops instead of asking for access again.
- A failed undo of the last person's no longer stops the next person's Ctrl+Z from going through.
- Disconnect calendar now also waits for queued Ctrl+Z / Ctrl+Y presses and for an "All events" save or delete still on its way, and nothing fetches by itself afterwards, so Google's window never opens without being asked.
