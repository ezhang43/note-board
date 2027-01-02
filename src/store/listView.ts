import { deviceStorage } from './env';

// Whether a phone shows the open board as a list (owner request 2027-01-02). One setting for every board,
// kept on this device like the text size: never synced, never undone, and no part of any board.

const KEY = 'note-board:list-view';

export function createListView(storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
  // On until the person turns it off (owner request 2027-01-03): a board shrunk to a phone is too small to read.
  let on = true;
  try {
    on = storage?.getItem(KEY) !== '0';
  } catch {
    // Blocked storage: the list, as usual.
  }
  const listeners = new Set<() => void>();
  return {
    get: () => on,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    toggle() {
      on = !on;
      listeners.forEach((l) => l());
      try {
        storage?.setItem(KEY, on ? '1' : '0');
      } catch {
        // Full or blocked storage: it still holds until the page is closed.
      }
    },
  };
}

export const listView = createListView(deviceStorage());
