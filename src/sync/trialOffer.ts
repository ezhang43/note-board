import { askInTurn } from '../components/ConfirmDialog';
import { shownName } from '../model/board';
import { BOARD_KEY } from '../model/persist';
import { withArchived } from '../model/archive';
import { trialBoards } from '../model/trial';
import { ADDED_KEY, NOT_NOW_KEY, TOO_BIG_KEY, TRIAL } from '../model/trialKey';
import { clearTrial } from '../model/trialStorage';
import { contentHash } from '../model/versions';
import { OPEN_BOARD_KEY, readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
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
/** What one account was given of the trial, so the same thing never goes into it twice. */
interface Added {
  /** The whole trial's fingerprint as it was added. */
  of: string;
  /** Each of the trial's boards that went in: its id in the account, and its fingerprint then. */
  boards: Record<string, { id: string; of: string }>;
  /** The account ids the latest add created: until they are all there, it isn't known to have got in. */
  last: string[];
}

const readTrial = (device: Device) => device.getItem(TRIAL + BOARD_KEY);

/** Every account's record, by uid. */
function readAdded(device: Device): Record<string, Added> {
  try {
    const got = JSON.parse(device.getItem(ADDED_KEY) ?? 'null') as Record<string, Added> | null;
    return got && typeof got === 'object' ? got : {};
  } catch {
    return {};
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
    // Changed since: it stays, with the record of what went in.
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
  /** What this account was given of this trial before (another account's record is its own). */
  const added = (): Added | null => {
    const got = readAdded(device)[account.uid];
    return got?.boards && got.last ? got : null;
  };
  const inAccount = (id: string) => {
    const { boards, trash } = store.workspace();
    return !!(boards[id] || trash?.[id]);
  };
  /** Whether any of it is in the account (or its Trash): added by a page that closed, or before the trial changed. */
  const there = (record: Added | null) => !!record && Object.values(record.boards).some(({ id }) => inAccount(id));
  /** Whether the latest add got in. */
  const landed = (record: Added) => record.last.every(inAccount);
  /** The trial as it is now, and what of it is to be added to the account as that is now; null when it can't be read (then it stays as it is). */
  const look = () => {
    const raw = readTrial(device);
    const ws = readWorkspace(raw)?.ws;
    if (raw === null || !ws) return null;
    const of = contentHash(raw);
    const record = added();
    const prints = Object.fromEntries(Object.entries(ws.boards).map(([id, b]) => [id, contentHash(JSON.stringify(b))]));
    // Its boards that didn't change since they went in keep the same ids, so a tab that hasn't had them yet doesn't make second ones.
    const same = Object.entries(record?.boards ?? {}).filter(([id, b]) => b.of === prints[id]);
    const known = Object.fromEntries(same.map(([id, b]) => [id, b.id]));
    // Those known to be in aren't added again (also not one deleted in the account since); a lost add's are.
    const skip = new Set(there(record) ? same.filter(([, b]) => landed(record!) || !record!.last.includes(b.id)).map(([id]) => id) : []);
    const add = trialBoards(ws, store.workspace(), shared(), device.getItem(TRIAL + OPEN_BOARD_KEY), undefined, known, skip);
    return { of, add, prints, changed: there(record) && record!.of !== of };
  };
  /** Whether it fits under the online limit; if not it stays in this browser, and a note says so. */
  const fits = (of: string, add: NonNullable<ReturnType<typeof trialBoards>>) => {
    const ws = store.workspace();
    // Boards in a share are saved apart and don't count (as in duplicateBoard).
    const own = Object.entries(ws.boards).filter(([id]) => id === ws.home || !shared().includes(id));
    const after = add.archived.filter((id) => !ws.boards[id]).reduce(withArchived, { ...ws, boards: { ...Object.fromEntries(own), ...add.boards } } as Workspace);
    if (!overLimit(serializeWorkspace(after))) return true;
    // Not a "Not now": it is asked about once there is room. The note shows once for the trial as it is.
    if (device.getItem(TOO_BIG_KEY) === of) return false;
    note(device, TOO_BIG_KEY, of);
    collab.setNotice('The board you tried couldn’t be added: it would pass your 900,000-character online limit. It’s still in this browser.');
    return false;
  };

  const trial = look();
  if (!trial) return;
  const prior = added();
  // Added already as it is now (or nothing on it is new), and not known to be saved online yet.
  if (there(prior) && ((prior!.of === trial.of && landed(prior!)) || !trial.add)) return clearOnceSaved(device, account, trial.of);
  if (!trial.add || device.getItem(NOT_NOW_KEY) === trial.of) return;
  if (!fits(trial.of, trial.add)) return;

  const many = trial.add.shown > 1;
  const noted = device.getItem(ADDED_KEY);
  const yes = await askUser(
    {
      title: many ? `Add the ${trial.add.shown} boards you tried?` : 'Add the board you tried?',
      body: trial.changed
        ? `What you tried was added to ${account.name} before and has changed since. The newer ${many ? 'versions go in as new boards' : 'version goes in as a new board'} beside the earlier ones. The boards already there don’t change.`
        : `${many ? 'They were' : 'It was'} made in this browser before signing in. ${many ? 'They go' : 'It goes'} into ${account.name} as ${many ? 'new boards' : 'a new board'}. The boards already there don’t change.`,
      action: many ? 'Add boards' : 'Add board',
      cancel: 'Not now',
    },
    account.same,
  );
  if (!account.same()) return;
  // Looked at again: another tab may have changed it meanwhile, or asked too and added it already.
  const now = look();
  if (!now?.add || yes === null || device.getItem(ADDED_KEY) !== noted) return;
  if (!yes) return note(device, NOT_NOW_KEY, now.of);
  if (!fits(now.of, now.add)) return;
  const { boards, open, archived, ids } = now.add;
  const mine = store.workspace().boards;
  const before = added();
  const record: Added = {
    of: now.of,
    last: Object.values(ids),
    boards: { ...(there(before) ? before!.boards : {}), ...Object.fromEntries(Object.entries(ids).map(([from, id]) => [from, { id, of: now.prints[from] }])) },
  };
  note(device, ADDED_KEY, JSON.stringify({ ...readAdded(device), [account.uid]: record }));
  store.addBoards(boards, open);
  for (const id of archived) if (!mine[id]) store.archiveBoard(id);
  store.flush();
  collab.setNotice(open ? `Added “${shownName(boards[open].name)}” to your boards.` : 'Added what you tried to your account.');
  clearOnceSaved(device, account, now.of);
}
