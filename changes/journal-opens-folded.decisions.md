## The Journal opens folded (2026-12-04)

- 2026-12-04 Owner request for job 383 ("when opening up the journal for the first time in a session, it should automatically collapse everything and only have the day's journal note entry open uncollapsed"). Calls made (the coordinator's, recorded while building):
  1. **"Session" means this page load:** from opening the app until a reload or closing the tab. The folds are held in memory only (a module variable); nothing is saved, synced, backed up or undoable.
  2. **First open in a session:** every general note and every earlier day is folded, and today's page is open with the cursor in it. Week and month group headers keep their current saved behavior, so the folded days' two-line previews stay visible.
  3. **Later opens in the same session** keep the folds the person left (an unfolded general note stays unfolded). Today's page is always open, with the cursor in it. A reload starts over.
  4. Fold all / Unfold all and the per-note arrows work as before. The phone behaves the same.
  5. The placeholder "General notes" note (shown before any is written) keeps its id for the session so its fold is remembered too.
