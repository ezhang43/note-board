import { CHECKLIST_FONT_KEY, FONT_KEY } from './font';
import { BOARD_KEY, type StorageLike } from './persist';
import { COLOR_THEME_KEY, THEME_KEY } from './theme';
import { TRIAL } from './trialKey';

// How a board being tried is saved on the device. Apart from trialKey.ts, which the sign-in screen carries.

type DeviceStorage = StorageLike & { removeItem(key: string): void };

/** How this device looks (light or dark, color theme, text size) is the same with or without an account. */
const LOOKS: string[] = [THEME_KEY, COLOR_THEME_KEY, FONT_KEY, CHECKLIST_FONT_KEY];

/** What one tab knows of the trial in the device's storage, so it never saves over another tab's work (store/trialTabs.ts). */
export interface TrialTab {
  /** The boards as this tab last read, saved or took them in. */
  seen?: string | null;
  /** Another tab saved since then: what to save instead, so that work stays. */
  combine?: (seen: string | null, mine: string, theirs: string) => string;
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
      const saved = theirs !== null && theirs !== tab.seen && tab.combine ? tab.combine(tab.seen ?? null, v, theirs) : v;
      // Theirs as it is (a newer version's): not taken in, so it is asked about again at the next save.
      if (saved === theirs && saved !== v) return;
      storage.setItem(key(k), saved);
      tab.seen = saved;
    },
    removeItem: (k) => storage.removeItem(key(k)),
  };
}

/** Takes the trial and everything kept with it (its version history, "Not now") off the device. */
export function clearTrial(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const k of keys) if (k?.startsWith(TRIAL)) storage.removeItem(k);
}
