import { CHECKLIST_FONT_KEY, FONT_KEY } from './font';
import { BOARD_KEY, UNREADABLE_KEY, type StorageLike } from './persist';
import { COLOR_THEME_KEY, THEME_KEY } from './theme';
import { TRIAL } from './trialKey';

// How a board being tried is saved on the device. Apart from trialKey.ts, which the sign-in screen carries.

type DeviceStorage = StorageLike & { removeItem(key: string): void };

/** How this device looks (light or dark, color theme, text size) is the same with or without an account. */
const LOOKS: string[] = [THEME_KEY, COLOR_THEME_KEY, FONT_KEY, CHECKLIST_FONT_KEY];

/** What one tab knows of the trial in the device's storage, so it never saves over another tab's work (store/trialTabs.ts). */
export interface TrialTab {
  /** The boards both this tab and the storage last had: what a later difference is counted from. */
  seen?: string | null;
  /** Another tab saved, or took the trial away (null), since then: what to save instead, so that work stays. Null: save nothing. */
  combine?: (seen: string | null, mine: string, theirs: string | null) => string | null;
  /** `saved`, which holds more than this tab has, was written: to be taken in. */
  combined?: (saved: string) => void;
}
export const thisTab: TrialTab = {};

/** The device's storage as the trial sees it: everything but the device's look under names of its own. */
export function trialStorage(storage: DeviceStorage, tab: TrialTab = thisTab): DeviceStorage {
  const key = (k: string) => (LOOKS.includes(k) ? k : TRIAL + k);
  return {
    getItem: (k) => {
      const value = storage.getItem(key(k));
      if (k === BOARD_KEY && tab.seen === undefined) tab.seen = value;
      return value;
    },
    setItem: (k, v) => {
      if (k !== BOARD_KEY) return storage.setItem(key(k), v);
      const theirs = storage.getItem(key(k));
      const changed = theirs !== (tab.seen ?? null) && tab.combine;
      const saved = changed ? changed(tab.seen ?? null, v, theirs) : v;
      if (saved === null) return;
      storage.setItem(key(k), saved); // throws when the storage is full: then nothing counts as kept
      // What this tab has, not what others added to it, until those are taken in.
      tab.seen = v;
      if (saved !== v) tab.combined?.(saved);
    },
    removeItem: (k) => storage.removeItem(key(k)),
  };
}

/** Takes the trial and everything kept with it (its version history, "Not now") off the device; a copy kept of an unreadable save stays. */
export function clearTrial(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const k of keys) if (k?.startsWith(TRIAL) && !k.startsWith(TRIAL + UNREADABLE_KEY)) storage.removeItem(k);
}
