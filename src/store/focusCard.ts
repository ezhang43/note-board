import { useSyncExternalStore } from 'react';

// Focused card modal (Wave 1, 3-state density: Collapsed <-> On Canvas <-> Focus Modal).
// Pure view state: never saved, never synced, never undoable.

let openId: string | null = null;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export const focusCard = {
  get: () => openId,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  open(cardId: string) {
    if (openId === cardId) return;
    openId = cardId;
    notify();
  },
  close() {
    if (openId === null) return;
    openId = null;
    notify();
  },
};

export function useFocusCard(): string | null {
  return useSyncExternalStore(focusCard.subscribe, focusCard.get, focusCard.get);
}
