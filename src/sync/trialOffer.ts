import { askInTurn } from '../components/ConfirmDialog';
import { shownName } from '../model/board';
import { BOARD_KEY } from '../model/persist';
import { trialBoards } from '../model/trial';
import { ADDED_KEY, NOT_NOW_KEY, TOO_BIG_KEY, TRIAL } from '../model/trialKey';
import { clearTrial } from '../model/trialStorage';
import { contentHash } from '../model/versions';
import { OPEN_BOARD_KEY, readWorkspace, serializeWorkspace } from '../model/workspace';
import type { Store } from '../store/store';
import { overLimit } from '../store/syncLimits';
import { collab } from './collabSession';

// After signing in, a board tried before in this browser (src/model/trialKey.ts) is offered once: added to the account
// beside its own boards, or left where it is (owner request, 2027-01-02). The only place a trial reaches an account:
// without the two calls of offerTrial (session.ts, demo.ts) it stays in the browser for good.

/** The signed-in person's account, as far as this needs it. */
export interface Account {
  uid: string;
  /** What the question calls it: on a shared computer it may not be the account of whoever tried the board. */
  name: string;
  /** Whether that person is still the one signed in. */
  same: () => boolean;
  /** Whether everything in the account here is saved online. */
  saved: () => boolean;
  /** Calls `listener` whenever `saved` may have changed; returns a function that stops it. */
  subscribe: (listener: () => void) => () => void;
}

type Device = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;
interface Added {
  uid: string;
  boards: string[];
  /** The trial's fingerprint as it was added. */
  of: string;
}

const readTrial = (device: Device) => device.getItem(TRIAL + BOARD_KEY);

function readAdded(device: Device): Added | null {
  try {
    const got = JSON.parse(device.getItem(ADDED_KEY) ?? 'null') as Added | null;
    return got && Array.isArray(got.boards) ? got : null;
  } catch {
    return null;
  }
}

/** Kept if there is room: without it the person may only be asked once more. */
function note(device: Device, key: string, value: string) {
  try {
    device.setItem(key, value);
  } catch {
    // Storage full.
  }
}

/** Takes the trial off the device once the account it was added to is saved online, unless it was changed since. */
function clearOnceSaved(device: Device, account: Account, of: string) {
  let stop = () => {};
  const check = () => {
    if (!account.same()) return stop();
    if (!account.saved()) return;
    stop();
    const raw = readTrial(device);
    if (raw !== null && contentHash(raw) === of) clearTrial(device);
    else device.removeItem(ADDED_KEY);
  };
  stop = account.subscribe(check);
  check();
}

/** Waits until it is known which boards are shared. */
function sharesKnown(store: Store): Promise<void> {
  return new Promise((resolve) => {
    let stop = () => {};
    const check = () => {
      if (!store.getState().ui.sharesKnown) return;
      stop();
      resolve();
    };
    stop = store.subscribe(check);
    check();
  });
}

/** Call once the account's own boards, as they are online, are in `store`. */
export async function offerTrial(store: Store, device: Device, account: Account, askUser: typeof askInTurn = askInTurn): Promise<void> {
  // Until it is known which boards are shared, one of those could be taken for the account's own.
  await sharesKnown(store);
  if (!account.same()) return;
  const shared = () => store.getState().ui.shares.flatMap((s) => s.boards);
  /** The trial as it is now, and what it adds to the account as that is now; null when there is nothing to add, or it can't be read (then it stays as it is). */
  const look = () => {
    const raw = readTrial(device);
    const ws = readWorkspace(raw)?.ws;
    const add = ws && trialBoards(ws, store.workspace(), shared(), device.getItem(TRIAL + OPEN_BOARD_KEY));
    return raw !== null && add ? { of: contentHash(raw), add } : null;
  };
  /** Whether it fits under the online limit; if not it stays in this browser, and a note says so. */
  const fits = ({ of, add }: NonNullable<ReturnType<typeof look>>) => {
    const ws = store.workspace();
    // Boards in a share are saved apart and don't count (as in duplicateBoard).
    const own = Object.entries(ws.boards).filter(([id]) => id === ws.home || !shared().includes(id));
    if (!overLimit(serializeWorkspace({ ...ws, boards: { ...Object.fromEntries(own), ...add.boards } }))) return true;
    // Not a "Not now": it is asked about once there is room. The note shows once for the trial as it is.
    if (device.getItem(TOO_BIG_KEY) === of) return false;
    note(device, TOO_BIG_KEY, of);
    collab.setNotice('The board you tried couldn’t be added: it would pass your 900,000-character online limit. It’s still in this browser.');
    return false;
  };

  const trial = look();
  if (!trial) return;
  /** The boards this trial, as it is now, was added to this account as (another account's are theirs to finish). */
  const addedAs = (of: string) => {
    const got = readAdded(device);
    return got?.of === of && got.uid === account.uid ? got.boards : null;
  };
  const before = addedAs(trial.of);
  if (before) {
    // Added already, by a page that closed before it was known to be saved online.
    const { boards, trash } = store.workspace();
    if (before.some((id) => boards[id] || trash?.[id])) return clearOnceSaved(device, account, trial.of);
    device.removeItem(ADDED_KEY); // it didn't get in
  } else if (device.getItem(NOT_NOW_KEY) === trial.of) return;
  if (!fits(trial)) return;

  const many = trial.add.shown > 1;
  const yes = await askUser(
    {
      title: many ? `Add the ${trial.add.shown} boards you tried?` : 'Add the board you tried?',
      body: `${many ? 'They were' : 'It was'} made in this browser before signing in. ${many ? 'They go' : 'It goes'} into ${account.name} as ${many ? 'new boards' : 'a new board'}. The boards already there don’t change.`,
      action: many ? 'Add boards' : 'Add board',
      cancel: 'Not now',
    },
    account.same,
  );
  if (!account.same()) return;
  // Looked at again: another tab may have changed it meanwhile, or asked too and added it already.
  const now = look();
  if (!now || addedAs(now.of) || yes === null) return;
  if (!yes) return note(device, NOT_NOW_KEY, now.of);
  if (!fits(now)) return;
  const { boards, open } = now.add;
  note(device, ADDED_KEY, JSON.stringify({ uid: account.uid, boards: Object.keys(boards), of: now.of } satisfies Added));
  store.addBoards(boards, open);
  store.flush();
  collab.setNotice(open ? `Added “${shownName(boards[open].name)}” to your boards.` : 'Added what you tried to your account.');
  clearOnceSaved(device, account, now.of);
}
