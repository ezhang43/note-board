import { serializeWorkspace } from '../model/workspace';
import type { StorageLike } from '../model/persist';
import { collab } from '../sync/collabSession';
import { deviceStorage } from './env';
import type { Store } from './store';
import { ONLINE_LIMIT } from './syncLimits';

// How much of a person's online space their boards take, and the note that says so before it is full
// (owner OK, 2027-01-02; idea #14 of the competitor report). Until then the app only said so once a save
// had been refused. Reads the boards; changes and sends nothing.

/** The most text that fits in one Firestore document (1 MiB, less 4 KB for what is saved beside the boards), in bytes: most letters outside English take 2 or 3. */
const FIRESTORE_BYTES = 1_044_000;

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
/** Closed at one of these, the note comes there again only after the space was this much below it (so typing around 80% doesn't repeat it). */
const FREED = 0.05;
/** The boards are measured once nothing has changed for this long. */
export const NOTE_WAIT_MS = 3000;
/** The level (0.8 or 0.95) the note was last closed at on this device, and by whom ("0.8 uid"): another person here still gets theirs. No board data. */
const CLOSED_KEY = 'note-board:space-note-closed';

export interface SpaceNote {
  text: string;
  /** Closes it, also for the next time the app opens. */
  close: () => void;
}

/**
 * Watches the boards and calls `show` with the note there should be now (null: none). Over the limit there is
 * none: the red "Couldn’t save online" banner says it. Returns a function that stops watching.
 */
export function watchSpace(store: Store, show: (note: SpaceNote | null) => void, storage: StorageLike | null = deviceStorage()) {
  let closed = '';
  const me = () => ` ${collab.me()?.uid ?? ''}`;
  const closedAt = () => {
    try {
      if (!closed.endsWith(me())) closed = storage?.getItem(CLOSED_KEY) ?? '';
    } catch {
      // Blocked storage: the note comes again the next time the app opens.
    }
    return closed.endsWith(me()) ? parseFloat(closed) || 0 : 0;
  };
  const closeAt = (level: number) => {
    closed = `${level}${me()}`;
    try {
      storage?.setItem(CLOSED_KEY, closed);
    } catch {
      // As above.
    }
  };
  const check = () => {
    const used = ownSpaceUsed(store);
    if (used === null) return show(null);
    const level = used >= ALMOST_FULL ? ALMOST_FULL : used >= NEARLY_FULL ? NEARLY_FULL : 0;
    if (used < closedAt() - FREED) closeAt(level); // making room is no news, filling up again later is
    if (level <= closedAt() || used > 1) return show(null);
    show({
      text: `Your online space is ${Math.floor(used * 100)}% full. Once it’s full, new changes stay on this device only. File in the ⋯ menu shows how to make room.`,
      close: () => {
        closeAt(level);
        show(null);
      },
    });
  };
  let seen: unknown[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    const { shares, sharesKnown } = store.getState().ui;
    const now = [store.workspace(), shares, sharesKnown];
    if (now.every((part, i) => part === seen[i])) return;
    seen = now;
    clearTimeout(timer);
    timer = setTimeout(check, NOTE_WAIT_MS);
  };
  const unsubscribe = store.subscribe(changed);
  changed();
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
