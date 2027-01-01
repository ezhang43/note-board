import { deepEqual } from '../model/merge';
import { mergeWorkspaces } from '../model/mergeWorkspace';
import { BOARD_KEY } from '../model/persist';
import { TRIAL } from '../model/trialKey';
import { parseWorkspace, readWorkspace, serializeWorkspace } from '../model/workspace';
import { isGestureBusy } from './gestureBusy';
import type { Store } from './store';

// A board tried before signing in (TrialApp.tsx) is kept in this browser only: whether it really is, and
// the other tabs that have it open.

const KEY = TRIAL + BOARD_KEY;

/** Whether the boards on the screen are the ones in `raw`, a save of them (both read the same way). */
const isOnScreen = (store: Store, raw: string | null) => deepEqual(parseWorkspace(serializeWorkspace(store.workspace())), readWorkspace(raw)?.ws);

/** Whether the trial is kept in this browser as it is on the screen (not so once the storage is full). */
export const savedHere = (store: Store, device: Pick<Storage, 'getItem'>) => isOnScreen(store, device.getItem(KEY));

/**
 * Keeps this tab's trial the same as the other tabs': returns what to do when one of them changes the browser's
 * storage. What it saved is combined with words not saved yet here, as between two devices, and waits for a drag in
 * progress to end. Once the trial was added to an account it is gone from the storage: `leave`.
 */
export function followOtherTabs(store: Store, leave: () => void) {
  /** What the storage held before the first change still waiting, and after the last. */
  let waiting: { before: string | null; after: string } | null = null;
  const take = () => {
    if (!waiting || isGestureBusy(store)) return;
    const { before, after } = waiting;
    waiting = null;
    const theirs = readWorkspace(after)?.ws;
    if (!theirs) return;
    const mine = store.workspace();
    const both = mergeWorkspaces(parseWorkspace(before), mine, theirs);
    if (both !== mine) store.replaceWorkspace(both);
  };
  // Not inside the change that ended the drag: the store's other listeners would see this one first.
  store.subscribe(() => waiting && queueMicrotask(take));
  return ({ key, oldValue, newValue }: Pick<StorageEvent, 'key' | 'oldValue' | 'newValue'>) => {
    if (key !== KEY) return;
    if (newValue === null) {
      waiting = null;
      // Words not saved yet stay, and are saved as a trial again.
      if (isOnScreen(store, oldValue)) leave();
      return;
    }
    waiting = { before: waiting ? waiting.before : oldValue, after: newValue };
    take();
  };
}
