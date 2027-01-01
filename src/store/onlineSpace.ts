import { serializeWorkspace } from '../model/workspace';
import type { StorageLike } from '../model/persist';
import { collab } from '../sync/collabSession';
import { deviceStorage } from './env';
import type { Store } from './store';
import { ONLINE_LIMIT } from './syncLimits';

// How much of a person's online space their boards take, and the note that says so before it is full
// (owner OK, 2027-01-02; idea #14 of the competitor report). Until then the app only said so once a save
// had been refused. Reads the boards; changes and sends nothing.

/** The longest text Firestore holds in one document (1 MiB less 89 bytes), in bytes: most letters outside English take 2 or 3. */
const FIRESTORE_BYTES = 1_048_487;

/** The part of the online space saved boards (`data`) take; over 1, saving them online is refused. */
export function spaceUsed(data: string): number {
  let characters = 0;
  for (const _ of data) characters++; // as the online rules count: an emoji is one (see overLimit)
  return Math.max(characters / ONLINE_LIMIT, new TextEncoder().encode(data).length / FIRESTORE_BYTES);
}

/**
 * The part of it the person's own boards and Trash take, as sync sends them. Null where nothing is saved
 * online, and until it is known which boards are shared: each of those has as much space again, of its own.
 */
export function ownSpaceUsed(store: Store): number | null {
  const sharing = collab.sharing();
  if (!sharing || !store.getState().ui.sharesKnown) return null;
  const { home, boards, trash } = store.workspace();
  const own = Object.fromEntries(Object.entries(boards).filter(([id]) => id === home || !sharing.isShared(id)));
  return spaceUsed(serializeWorkspace({ home, boards: own, ...(trash ? { trash } : {}) }));
}

/** From here the note comes, and the File menu says how to make room. */
export const NEARLY_FULL = 0.8;
/** From here the note comes once more. */
export const ALMOST_FULL = 0.95;
/** After a note, this much must be freed before it can come again (so typing around 80% doesn't repeat it). */
const FREED = 0.05;
/** The boards are measured once nothing has changed for this long. */
export const HINT_WAIT_MS = 3000;
/** How full the space was called last on this device (0.8 or 0.95). A setting like the tour's: no board data, and not one person's. */
const HINTED_KEY = 'note-board:space-hinted';

const hint = (used: number) =>
  `Your online space is ${Math.floor(used * 100)}% full. Once it’s full, new changes stay on this device only. File in the ⋯ menu shows how to make room.`;

/** Watches the boards and shows the note once at each of the two levels; returns a function that stops it. */
export function watchSpace(store: Store, storage: StorageLike | null = deviceStorage()) {
  let hinted = 0;
  try {
    hinted = Number(storage?.getItem(HINTED_KEY)) || 0;
  } catch {
    // Blocked storage: the note may come again the next time the app opens.
  }
  const remember = (level: number) => {
    if (level === hinted) return;
    hinted = level;
    try {
      storage?.setItem(HINTED_KEY, String(level));
    } catch {
      // As above.
    }
  };
  /** The note as shown from here, if it is the one still on screen. */
  let shown: string | null = null;
  const takeAway = () => {
    if (shown !== null && collab.notice() === shown) collab.setNotice(null);
    shown = null;
  };
  const check = () => {
    const used = ownSpaceUsed(store);
    if (used === null) return;
    const level = used >= ALMOST_FULL ? ALMOST_FULL : used >= NEARLY_FULL ? NEARLY_FULL : 0;
    const freed = used < hinted - FREED;
    if (!level || freed) takeAway();
    if (freed) remember(level); // making room is no news
    // Over the limit the red "Couldn’t save online" banner says it; another note isn't replaced (this one comes after a later change).
    if (level <= hinted || used > 1 || (collab.notice() !== null && collab.notice() !== shown)) return;
    remember(level);
    shown = hint(used);
    collab.setNotice(shown);
  };
  let seen: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    const { shares, sharesKnown } = store.getState().ui;
    const now = [store.workspace(), shares, sharesKnown];
    if (now.every((part, i) => part === seen[i])) return;
    seen = now;
    clearTimeout(timer);
    timer = setTimeout(check, HINT_WAIT_MS);
  };
  const unsubscribe = store.subscribe(changed);
  changed();
  return () => {
    clearTimeout(timer);
    unsubscribe();
    takeAway(); // signing out: not for whoever is next
  };
}
