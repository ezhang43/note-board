import { askInTurn } from '../components/ConfirmDialog';
import { shownName } from '../model/board';
import { mergeWorkspaces } from '../model/mergeWorkspace';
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
  /** The account's board for each of the trial's, so the same trial never becomes a second copy. */
  ids: Record<string, string>;
  /** The trial's fingerprint as it was added. */
  of: string;
  /** The trial as it was added, to tell what changed in it since (left out when there is no room for it). */
  was?: string;
}

const readTrial = (device: Device) => device.getItem(TRIAL + BOARD_KEY);

function readAdded(device: Device): Added | null {
  try {
    const got = JSON.parse(device.getItem(ADDED_KEY) ?? 'null') as Added | null;
    return got && typeof got.ids === 'object' && got.ids ? got : null;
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
    // Changed since: it stays, and so does the note of which boards are its, for the changes to go into.
    if (raw !== null && contentHash(raw) === of) clearTrial(device);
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
  /** What this account was given of this trial (another account's is theirs to finish). */
  const added = () => {
    const got = readAdded(device);
    return got?.uid === account.uid ? got : null;
  };
  const inAccount = (id: string) => {
    const { boards, trash } = store.workspace();
    return !!(boards[id] || trash?.[id]);
  };
  /** The trial as it is now, and what it adds to the account as that is now; null when there is nothing to add, or it can't be read (then it stays as it is). */
  const look = () => {
    const raw = readTrial(device);
    const ws = readWorkspace(raw)?.ws;
    // A board of it now in the account's Trash is left there; the trial's comes as a new one.
    const known = Object.fromEntries(Object.entries(added()?.ids ?? {}).filter(([, id]) => !store.workspace().trash?.[id]));
    const add = ws && trialBoards(ws, store.workspace(), shared(), device.getItem(TRIAL + OPEN_BOARD_KEY), undefined, known);
    return raw !== null && add ? { raw, of: contentHash(raw), add } : null;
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
  const prior = added();
  /** Some of it is in the account already, added by a page that closed, or before it changed. */
  const there = !!prior && Object.values(prior.ids).some(inAccount);
  // Added already as it is now, and not known to be saved online yet.
  if (there && prior.of === trial.of) return clearOnceSaved(device, account, trial.of);
  if (device.getItem(NOT_NOW_KEY) === trial.of) return;
  if (!fits(trial)) return;

  const many = trial.add.shown > 1;
  const noted = device.getItem(ADDED_KEY);
  const yes = await askUser(
    there
      ? {
          title: 'Add what you changed in the board you tried?',
          body: `It was added to ${account.name} already. What was changed in this browser since goes into the same boards there.`,
          action: 'Add changes',
          cancel: 'Not now',
        }
      : {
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
  if (!now || yes === null || device.getItem(ADDED_KEY) !== noted) return;
  if (!yes) return note(device, NOT_NOW_KEY, now.of);
  if (!fits(now)) return;
  const { boards, open, archived, ids } = now.add;
  // While an earlier version is on screen boards can't be changed, so nothing is noted as added: asked again next time.
  if (there && store.getState().ui.preview) return;
  const before = added();
  const record: Added = { uid: account.uid, ids: { ...before?.ids, ...ids }, of: now.of };
  // Without room for `was`, the ids alone still keep it from becoming a second copy.
  note(device, ADDED_KEY, JSON.stringify(record));
  note(device, ADDED_KEY, JSON.stringify({ ...record, was: now.raw } satisfies Added));
  const mine = store.workspace();
  const fresh = Object.fromEntries(Object.entries(boards).filter(([id]) => !mine.boards[id]));
  const old = Object.keys(boards).filter((id) => mine.boards[id]);
  if (old.length) {
    // Combined as between two devices, counted from what was added: nothing written in the account is lost.
    const was = readWorkspace(before?.was ?? null)?.ws;
    const base = (was && trialBoards(was, mine, shared(), null, undefined, record.ids)?.boards) || {};
    const only = (from: typeof boards) => ({ home: mine.home, boards: { ...Object.fromEntries(old.flatMap((id) => (from[id] ? [[id, from[id]]] : []))), [mine.home]: mine.boards[mine.home] } });
    const both = mergeWorkspaces(only(base), only(mine.boards), only(boards));
    store.updateBoards(Object.fromEntries(old.flatMap((id) => (id !== mine.home && both.boards[id] ? [[id, both.boards[id]]] : []))));
  }
  store.addBoards(fresh, open);
  for (const id of archived) if (fresh[id]) store.archiveBoard(id);
  store.flush();
  collab.setNotice(there ? 'Added your changes to your boards.' : open ? `Added “${shownName(boards[open].name)}” to your boards.` : 'Added what you tried to your account.');
  clearOnceSaved(device, account, now.of);
}
