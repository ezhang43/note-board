import { deepEqual } from '../model/merge';
import { savedByNewer } from '../model/sharing';
import { mergeWorkspaces } from '../model/mergeWorkspace';
import { BOARD_KEY } from '../model/persist';
import { TRIAL } from '../model/trialKey';
import { thisTab, type TrialTab } from '../model/trialStorage';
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
export function followOtherTabs(store: Store, leave: () => void, tab: TrialTab = thisTab, newer: () => void = () => {}) {
  /** The latest save of another tab not taken in yet. */
  let waiting: string | null = null;
  const take = () => {
    if (waiting === null || isGestureBusy(store)) return;
    const after = waiting;
    waiting = null;
    const theirs = readWorkspace(after)?.ws;
    if (!theirs) return;
    const mine = store.workspace();
    // Counted from what this tab last had, not from the save before this one, which it may have missed.
    const both = mergeWorkspaces(parseWorkspace(tab.seen ?? null), mine, theirs);
    tab.seen = after;
    if (both !== mine) store.replaceWorkspace(both);
  };
  // A save about to go over one this tab hasn't heard of (it was frozen, or brought back by Back) or hasn't taken in yet (a drag).
  tab.combine = (seen, mine, theirs) => {
    // Saved by a newer version than this tab runs: left as it is. A damaged one is written over.
    if (theirs !== null && savedByNewer(theirs)) {
      newer();
      return null;
    }
    // Gone: added to an account. Only what was written here since is kept, or it would be added twice.
    if (theirs === null && deepEqual(parseWorkspace(mine), parseWorkspace(seen))) {
      leave();
      return null;
    }
    const other = theirs === null ? parseWorkspace(null) : readWorkspace(theirs)?.ws;
    return other ? serializeWorkspace(mergeWorkspaces(parseWorkspace(seen), parseWorkspace(mine), other)) : mine;
  };
  tab.combined = (saved) => {
    waiting = saved;
    queueMicrotask(take);
  };
  // Not inside the change that ended the drag: the store's other listeners would see this one first.
  store.subscribe(() => waiting !== null && queueMicrotask(take));
  return ({ key, oldValue, newValue }: Pick<StorageEvent, 'key' | 'oldValue' | 'newValue'>) => {
    if (key !== KEY) return;
    if (savedByNewer(newValue)) return newer();
    if (newValue === null) {
      waiting = null;
      // Words not saved yet stay, and are saved as a trial again.
      if (isOnScreen(store, oldValue)) leave();
      return;
    }
    waiting = newValue;
    take();
  };
}
