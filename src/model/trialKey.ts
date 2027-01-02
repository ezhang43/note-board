import { CHECKLIST_FONT_KEY, FONT_KEY } from './font';
import { BOARD_KEY, type StorageLike } from './persist';
import { COLOR_THEME_KEY, THEME_KEY } from './theme';

// The board a person can try before signing in (owner request, 2027-01-02), at ?try on the app's address. It stays in
// this browser, in a place of its own, so it never mixes with boards an account keeps on the device. Small, as the
// sign-in screen carries it; what goes into an account after signing in is worked out in trial.ts.

/** Every name the trial is kept under starts with this. */
export const TRIAL = 'trial:';
/** A fingerprint of the trial the person said "Not now" to, so it isn't asked about again until it changes. */
export const NOT_NOW_KEY = `${TRIAL}not-now`;
/** The trial was added to an account but isn't known to be saved online yet: whose, which boards, and the trial's fingerprint. */
export const ADDED_KEY = `${TRIAL}added`;
/** A fingerprint of the trial that didn't fit under the account's online limit, so the note saying so shows once. */
export const TOO_BIG_KEY = `${TRIAL}too-big`;

/** The address's ?… part (none where there is no page, as in unit tests). */
const address = () => (typeof location === 'undefined' ? '' : location.search);
/** Whether the page was opened to try a board. */
export const trying = (search = address()) => new URLSearchParams(search).has('try');
/** Whether it was opened from a share or copy link, which brings a board (and perhaps a question) of its own. */
export const fromLink = (search = address()) => /[?&](join|copy)=/.test(search);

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

/** Whether a board tried here is kept on this device (false where storage is blocked). Opening the trial without changing anything keeps none. */
export function trialKept(storage: () => StorageLike): boolean {
  try {
    return storage().getItem(TRIAL + BOARD_KEY) !== null;
  } catch {
    return false;
  }
}

/** Takes the trial and everything kept with it (its version history, "Not now") off the device. */
export function clearTrial(storage: Pick<Storage, 'length' | 'key' | 'removeItem'>) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const k of keys) if (k?.startsWith(TRIAL)) storage.removeItem(k);
}
