## Five fixes for lost or exposed work (2026-12-29)

- Restoring a backup of every board now stops, and says so, if your boards as they are now can't be kept in Version history first. Before, it went ahead and boards made since the backup could be gone for good.
- A board you make with no connection is kept, even when BusyAnts hasn't yet heard which boards are shared with you. Before, it could be gone once you closed the page.
- A shared board or backup file with damaged data in it no longer stops your boards from loading. Only the damaged part is left out.
- Cards and checklist items copied in BusyAnts can't be pasted any more after signing out or switching account.
- Behind the scenes: changes to seven more files that save, combine or publish boards now always get the extra check before they go live.
