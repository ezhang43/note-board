import { deviceStorage } from './env';

// Whether a phone shows the open board as a list (owner request 2027-01-02). One setting for every board,
// kept on this device like the text size: never synced, never undone, and no part of any board.

const KEY = 'note-board:list-view';

export function createListView(storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
  let on = false;
  try {
    on = storage?.getItem(KEY) === '1';
  } catch {
    // Blocked storage: the board, as usual.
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
