import { BOARD_KEY, type StorageLike } from './persist';

// The board a person can try before signing in (owner request, 2027-01-02), at ?try on the app's address. It stays in
// this browser, in a place of its own, so it never mixes with boards an account keeps on the device. Small, as the
// sign-in screen carries it (the trial's own saving is in trialStorage.ts, which it doesn't); what goes into an account after signing in is worked out in trial.ts.

/** Every name the trial is kept under starts with this. */
export const TRIAL = 'trial:';
/** A fingerprint of the trial the person said "Not now" to, so it isn't asked about again until it changes. */
export const NOT_NOW_KEY = `${TRIAL}not-now`;
/** The trial was added to an account but isn't known to be saved online yet: whose, which boards, and the trial's fingerprint. */
export const ADDED_KEY = `${TRIAL}added`;
/** A fingerprint of the trial that didn't fit under the account's online limit, so the note saying so shows once. */
export const TOO_BIG_KEY = `${TRIAL}too-big`;

/** The address's ?… part (none where there is no page, as in unit tests). */
export const address = () => (typeof location === 'undefined' ? '' : location.search);
/** Whether the page was opened to try a board. */
export const trying = (search = address()) => new URLSearchParams(search).has('try');
/** Whether it was opened from a share or copy link, which brings a board (and perhaps a question) of its own. */
export const fromLink = (search = address()) => /[?&](join|copy)=/.test(search);

/** Whether a board tried here is kept on this device (false where storage is blocked). Opening the trial without changing anything keeps none. */
export function trialKept(storage: () => StorageLike): boolean {
  try {
    return storage().getItem(TRIAL + BOARD_KEY) !== null;
  } catch {
    return false;
  }
}
