import { deepEqual } from '../model/merge';
import { changesOnly, mergeWorkspaces, NOTHING } from '../model/mergeWorkspace';
import { contentHash } from '../model/versions';
import { HOME_ID, asVersion, readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
import { isGestureBusy } from './gestureBusy';
import type { Saves } from '../model/saves';
import { landed, type Tried, type Unsent, type UnsentStore } from './ownUnsent';
import type { Store } from './store';
import { overLimit, SYNC_DELAY } from './syncLimits';

export { ONLINE_LIMIT, overLimit, SYNC_DELAY } from './syncLimits';

/**
 * Sync lifecycle phase:
 * - `Loading` / `LoadingHeld`: waiting for the first online snapshot (`LoadingHeld` is set mid-callback
 *   when a `deleting` marker arrives on first load, before `handleFirstLoad` completes).
 * - `Active` / `ActiveFailed`: first load finished; normal two-way sync (`ActiveFailed` stays set after
 *   a refused upload until the boards here are online; versions from elsewhere are still combined in).
 * - `Held` / `HeldFailed`: another page is deleting the account (see RemoteDoc.deleting); uploads wait
 *   (`HeldFailed` preserves any prior refused upload so its banner survives).
 * - `Stopped`: terminal state (unreadable online copy, account gone, or `stop()` called); nothing more
 *   is sent or applied.
 */
const PHASE_LOADING = 0;
const PHASE_LOADING_HELD = 1;
const PHASE_ACTIVE = 2;
const PHASE_ACTIVE_FAILED = 3;
const PHASE_HELD = 4;
const PHASE_HELD_FAILED = 5;
const PHASE_STOPPED = 6;
type SyncPhase =
  | typeof PHASE_LOADING
  | typeof PHASE_LOADING_HELD
  | typeof PHASE_ACTIVE
  | typeof PHASE_ACTIVE_FAILED
  | typeof PHASE_HELD
  | typeof PHASE_HELD_FAILED
  | typeof PHASE_STOPPED;

/** The online copy of every board: the saved boards' JSON and which open page last wrote it. */
export interface RemoteDoc {
  data: string;
  client: string;
  /**
   * Not on the server yet: saves made on this device (by a page since closed, or another open tab)
   * still on their way. Only ever the first version.
   */
  pending?: true;
  /**
   * From this device's offline copy: the server's may be newer (job #148). Automatic tidying isn't
   * uploaded until the server's copy has come.
   */
  cached?: true;
  /**
   * The marker of the account being deleted (review 137-A H5), set by the page deleting it (`client`):
   * 'started' while it deletes (`data` still holds the boards), 'done' once they are gone (`data` is
   * empty). The online rules let no other page save boards or versions while there is one.
   */
  deleting?: 'started' | 'done';
  /** When the server saved it: a version from before the one a save of this page went over is old. */
  at?: number;
  /** The latest save of each page known to be in it (see Saves). */
  saves?: Saves;
}

/** What a save left online: `data` as it is there now, and when the version it was combined with was saved (`at`). */
export interface Written {
  data: string;
  readAt?: number;
}

/** The newest version online, as a save is given it. */
export type Latest = Pick<RemoteDoc, 'data' | 'saves' | 'deleting'>;

/** Where the online copy lives (Firestore in the app, a fake in tests). */
export interface Remote {
  /**
   * Calls `onChange` with each new version of the online copy, or null once it is certain
   * there is none yet. The first version may be `pending` (opening offline, or just after a
   * reload). Returns a function that stops watching.
   */
  watch(onChange: (doc: RemoteDoc | null) => void, onError: (e: unknown) => void): () => void;
  /**
   * Saves in one go on the server: `combine` is given the newest version there (null: none) and
   * returns what to save, or null when it can't be read (nothing is saved, and this rejects with
   * code 'unreadable'). It may be asked more than once. `doc` holds this page's boards alone, and
   * `save` the number of this save (`also`: those of closed pages whose changes it carries). Rejects if refused, or without a connection (then the caller
   * tries again). Resolving with nothing means `doc` was saved as it is.
   */
  write(doc: RemoteDoc & { save: number; also?: Saves }, combine: (latest: Latest | null) => string | null): Promise<Written | void>;
}

/**
 * How saving online is going (see startSync's onSaveState). 'held': changes made here wait while
 * another page deletes the account (review 181-A H1).
 */
export type SaveState = 'saving' | 'saved' | 'failed' | 'held';

/** A save that didn't get through (no connection) is tried again after this long. */
export const SYNC_RETRY_MS = 5000;
/** A save not answered by then is taken for one that didn't get through: Firestore may never answer when the sign-in can't be renewed (no connection). */
export const SAVE_WAIT_MS = 45_000;
/** What Firestore says when a save may work later as it is; anything else is a refusal, told to the person. */
const PASSING = ['unavailable', 'deadline-exceeded', 'aborted', 'cancelled', 'internal', 'unknown', 'resource-exhausted', 'failed-precondition', 'unauthenticated'];
/** The version the held-back-changes note is always written as (keep it: notes already on devices are; review 181-A H1). */
const HELD_NOTE_VERSION = 3;

/**
 * How long another page's 'started' marker holds this page's uploads back: after it, that page is
 * taken to have closed part-way and the boards go online again. The online rules allow that 10 minutes
 * after it was set (firestore.rules; a test checks they match). Counted from when it arrived, so this
 * device's clock doesn't matter.
 * simple: a page opened on a marker left behind long ago still waits this long.
 */
export const DELETING_WAIT_MS = 10.5 * 60_000;

/** Counts the saves of this page, from the clock, on through every start of the sync here. */
let saveNumber = 0;
const nextSave = () => (saveNumber = Math.max(saveNumber + 1, Date.now()));

/**
 * Keeps the store's board and the online copy the same. The first online version wins over
 * this device's board; if there is no online copy yet, this device's board is uploaded.
 * After that, changes made on several devices are combined (launch review, owner yes 2026-12-23;
 * mergeWorkspaces): a save goes over the newest online version with only what changed here since the
 * version last agreed (`online`), and a version arriving is combined with what isn't sent yet. Where
 * two devices changed the very same thing, the one saved last wins. Changes not online yet are kept
 * on the device (`opts.unsent`), so they are combined the same way after the page closes.
 * An online copy this page can't read (damaged, or saved by a newer version of the app) is
 * reported through onError and never shown or overwritten; syncing stops until the page reloads.
 */
export function startSync(
  store: Store,
  remote: Remote,
  opts: {
    client: string;
    onReady: () => void;
    /** Told once, when the online boards themselves are in (`onReady` may come sooner, from this device's offline copy of them). */
    onFresh?: () => void;
    onError: (e: unknown) => void;
    /**
     * How saving online is going: 'saving' while a change waits to upload, 'saved' once it is
     * online, 'failed' when an upload was refused (until a later one is saved).
     */
    onSaveState?: (state: SaveState) => void;
    /**
     * Boards shared with other people (owner request: editing together), or that may be until the
     * shares are known (ownBoardsGuard in sharing.ts). They sync through their share instead, so
     * they are neither uploaded here nor replaced by what arrives here.
     */
    isShared?: (boardId: string) => boolean;
    /**
     * The online boards, once there, are gone (the account was deleted on another device, job #63):
     * syncing has stopped, so they are never put back from here.
     */
    onGone?: () => void;
    /**
     * Review 181-A H1: changes made here wait while another page deletes the account. They are noted
     * on the device with a fingerprint of the online boards they were made on (null once they are
     * online, or when the boards online changed since), so a page that opens on those same boards
     * later keeps this device's copy and sends it, instead of throwing it away. `heldBase`: that note
     * as this page opened.
     */
    heldBase?: string | null;
    onHeld?: (base: string | null) => void;
    /** Where changes not online yet are kept on the device, and the pages open as this one started. */
    unsent?: UnsentStore;
    openPages?: ReadonlySet<string>;
    /** Told which boards such changes hold: they are the person's own (see ownBoardsGuard). */
    onOwn?: (boardIds: string[]) => void;
  },
) {
  const isShared = opts.isShared ?? (() => false);
  /** This person's own boards: every board but the shared ones, plus Trash. */
  const own = (ws: Workspace): Workspace => ({
    home: ws.home,
    boards: Object.fromEntries(Object.entries(ws.boards).filter(([id]) => id === ws.home || !isShared(id))),
    ...(ws.trash && Object.keys(ws.trash).length ? { trash: ws.trash } : {}),
  });
  /**
   * The person's own boards as compared with what was last synced: in id order, so the comparison
   * doesn't depend on the order the boards happen to be in here (what is sent keeps that order).
   */
  const ownKey = (ws: Workspace) => {
    const { boards, trash } = own(ws);
    const sortedBoards = Object.fromEntries(Object.keys(boards).sort().map((id) => [id, boards[id]]));
    const sortedTrash = trash && Object.keys(trash).length ? Object.fromEntries(Object.keys(trash).sort().map((id) => [id, trash[id]])) : undefined;
    return serializeWorkspace({ home: ws.home, boards: sortedBoards, ...(sortedTrash ? { trash: sortedTrash } : {}) });
  };
  /**
   * The note of changes held back (opts.heldBase), noted on the device: always written as saved by
   * HELD_NOTE_VERSION, so it still matches the same boards after a version bump.
   */
  // Of the boards only, as before Trash (job 376): a board leaving Trash after 30 days between the
  // note and the check mustn't make the same boards look different.
  const heldHash = (ws: Workspace) => contentHash(asVersion(ownKey({ home: ws.home, boards: ws.boards }), HELD_NOTE_VERSION));
  /** Boards from the online copy (with its Trash), plus the shared boards as they are here. */
  const withShared = (ws: Workspace): Workspace => {
    const here = store.workspace().boards;
    const shared = Object.keys(here).filter((id) => id !== ws.home && isShared(id));
    const boards = { ...own(ws).boards, ...Object.fromEntries(shared.map((id) => [id, here[id]])) };
    return ws.trash && Object.keys(ws.trash).length ? { home: ws.home, boards, trash: ws.trash } : { home: ws.home, boards };
  };
  let phase: SyncPhase = PHASE_LOADING;
  const isLoading = () => phase === PHASE_LOADING || phase === PHASE_LOADING_HELD;
  const isReady = () => phase >= PHASE_ACTIVE && phase <= PHASE_HELD_FAILED;
  const isHeld = () => phase === PHASE_LOADING_HELD || phase === PHASE_HELD || phase === PHASE_HELD_FAILED;
  const isFailed = () => phase === PHASE_ACTIVE_FAILED || phase === PHASE_HELD_FAILED;
  const setFailed = (value: boolean) => {
    if (phase === PHASE_ACTIVE || phase === PHASE_ACTIVE_FAILED) phase = value ? PHASE_ACTIVE_FAILED : PHASE_ACTIVE;
    else if (phase === PHASE_HELD || phase === PHASE_HELD_FAILED) phase = value ? PHASE_HELD_FAILED : PHASE_HELD;
  };
  /**
   * The boards (as ownKey) last sent or received, so nothing is sent back and forth twice. Received
   * versions are stored as this page would save them, since another page may order fields differently.
   */
  let lastSynced: string | null = null;
  /**
   * The person's own boards were changed on this page since they were last sent or received (job #148):
   * only then are they newer than a version arriving. Automatic tidying (blocks drawn at another size
   * here), a version this sync shows, and a change to a shared board don't count.
   */
  let madeHere = false;
  const synced = (key: string | null) => {
    lastSynced = key;
    madeHere = false;
  };
  let seenTidies = store.tidies();
  /** Set while this sync shows a version that arrived: that change isn't made here. */
  let applying = false;
  const show = (ws: Workspace) => {
    applying = true;
    try {
      store.replaceWorkspace(withShared(ws));
    } finally {
      applying = false;
    }
  };
  /** The server's copy (or word that there is none) has come, not just this device's offline copy. */
  let fresh = false;
  /** An online version that arrived mid-drag, or while a save was on its way: combined once that is over. */
  let waiting: { ws: Workspace; at?: number; saves?: Saves } | null = null;
  /** The save on its way, with the boards it sent. */
  let flight: { n: number; ws: Workspace; key: string; made: boolean; edited: string[]; adopted: Unsent[]; data: string; again: boolean } | null = null;
  let onItsWay: Promise<void> | null = null;
  /** Saves from this number on were made by this start of the sync. */
  const firstSave = nextSave();
  let savedHere = false;
  /**
   * This start's saves whose answer hasn't come, or never did (the connection went): each may have got
   * in. A version online says which saves it holds, so a change already there is never sent again
   * over newer work. All are kept until one is answered; one tried again unchanged is there once.
   */
  let maybe: Tried[] = [];
  /** Changes left on this device by pages since closed, now in this page's boards, until they are online. */
  let adopted: Unsent[] = [];
  /** The newest version a save of this page went over: any up to it is old news. */
  let wentOver = -Infinity;
  /** Pages open now, when a pick-up (see pickUp) came while it had to wait. */
  let owed: ReadonlySet<string> | null = null;
  /** Unsent boards this device opened from were refused: this page's replace the online ones once, as they were never agreed. */
  let replaceOnline = false;
  /** What the last version seen held. */
  let lastSaves: Saves | undefined;
  let lastBoards = store.workspace().boards;
  let lastTrash = store.workspace().trash;
  /**
   * Which of those boards were shared (once the first online version has come: until then the
   * sharing that answers isShared may not be set up yet, and no change counts as made here).
   */
  let sharedBefore = new Set<string>();
  /**
   * The online copy of the person's own boards as last received (all its boards, the ones shared
   * here too) or saved from here: what this page's changes are counted from. Its key as
   * `lastSynced` had it then (review 137-A M3). `editedHere`: boards the person changed on this page since.
   */
  let online: { ws: Workspace; key: string } | null = null;
  const editedHere = new Set<string>();
  let seenEdits = store.edits();
  const sawOnline = (ws: Workspace, key: string) => {
    online = { ws, key };
    editedHere.clear();
  };
  /**
   * Notes which boards are shared now; returns true if it will take some from the online copy. A
   * board that stopped being shared here and stays (a share deleted on another device, found out only
   * now) is one of the person's own again: if the online copy holds it, the other device made it its
   * own and may have changed it since, so that copy is taken, unless the person changed the board
   * here after it came (the most recent change wins). Waits for a drag to end (its drop is such a
   * change). A board that became shared here is never taken back (the online copy's is from before).
   * simple: a page that uploaded its own boards after that copy came no longer has it to take (the
   * upload left the board out, as it was shared), so its own copy goes up, as before.
   */
  const takeOnline = () => {
    if (isGestureBusy(store)) return false;
    const { boards } = store.workspace();
    const was = sharedBefore;
    sharedBefore = new Set(Object.keys(boards).filter(isShared));
    if (!online) return false;
    const seen = online;
    const newly = [...sharedBefore].filter((id) => !was.has(id) && seen.ws.boards[id]);
    if (newly.length) seen.ws = { ...seen.ws, boards: Object.fromEntries(Object.entries(seen.ws.boards).filter(([id]) => !newly.includes(id))) };
    const from = seen.ws.boards;
    const back = [...was].filter((id) => boards[id] && from[id] && !isShared(id) && !editedHere.has(id));
    if (!back.length) return false;
    // Not inside the store change that said so: the store's other listeners would see this one first.
    queueMicrotask(() => {
      if (phase === PHASE_STOPPED) return;
      const now = store.workspace().boards;
      const unchanged = back.filter((id) => now[id] === boards[id] && !isShared(id));
      const take = unchanged.filter((id) => !deepEqual(now[id], from[id]));
      const kept = unchanged.filter((id) => !take.includes(id));
      if (take.length) {
        applying = true;
        try {
          store.replaceBoards(Object.fromEntries(take.map((id) => [id, from[id]])));
        } finally {
          applying = false;
        }
      }
      if (kept.length) seen.ws = { ...seen.ws, boards: { ...seen.ws.boards, ...Object.fromEntries(kept.map((id) => [id, now[id]])) } };
      // Nothing was sent or received since that copy: what is online counts these boards too.
      if (lastSynced === seen.key) lastSynced = seen.key = ownKey(seen.ws);
      if (ownKey(store.workspace()) !== lastSynced) schedule();
    });
    return true;
  };
  let sharesSeen = store.getState().ui.shares;
  const sharedKey = () => JSON.stringify(store.getState().ui.shares.map((s) => s.boards));
  let lastShared = sharedKey();
  /**
   * Whether any board changed since last time, or which boards are shared did (opening another
   * board changes none: which board is open isn't synced). 'own' when one of the person's own boards
   * changed, else 'other' (only shared boards, or which boards are shared).
   */
  const boardsChanged = (): 'own' | 'other' | false => {
    const { home, boards, trash } = store.workspace();
    const before = lastBoards;
    lastBoards = boards;
    const trashChanged = trash !== lastTrash;
    lastTrash = trash;
    const ids = boards === before ? [] : [...new Set([...Object.keys(boards), ...Object.keys(before)])].filter((id) => boards[id] !== before[id]);
    if (store.edits() !== seenEdits) ids.forEach((id) => editedHere.add(id));
    seenEdits = store.edits();
    // A board that went counts as it was then: a share that ended takes its board away without it being one of theirs.
    const own = (id: string) => id === home || (id in boards ? !isShared(id) : !sharedBefore.has(id));
    const ready = isReady();
    const result = ready && (ids.some(own) || trashChanged) ? 'own' : 'other';
    if (ready) takeOnline();
    if (ids.length || trashChanged) return result;
    // Which boards are shared changed: the person's own boards to upload change with it (a board
    // just shared leaves them straight away). Only the boards count: a new list of people or a
    // link turned off isn't a change here (main session check: "Saving…" flickered).
    if (store.getState().ui.shares === sharesSeen) return false;
    sharesSeen = store.getState().ui.shares;
    const key = sharedKey();
    if (key === lastShared) return false;
    lastShared = key;
    return 'other';
  };
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clearUploadTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  /** Ends `held` if the deleting page's marker is left behind. */
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  const clearHoldTimer = () => {
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = null;
  };
  /** The marker said it is done, and opts.onGone was told. */
  let toldGone = false;
  /** A fingerprint of the boards in the marker holding this page back (null when there are none). */
  let heldOn: string | null = null;
  /** The note on the device of changes held back (see opts.heldBase). */
  let heldBase = opts.heldBase ?? null;
  const noteHeld = (base: string | null) => {
    if (base === heldBase) return;
    heldBase = base;
    opts.onHeld?.(base);
  };
  /** A change made here waits while the account is being deleted elsewhere: said so, and noted on the device. */
  const holdChange = () => {
    if (!isFailed()) opts.onSaveState?.('held');
    if (heldOn) noteHeld(heldOn);
  };
  /** Opened on this device's offline copy with changes held back noted: the server's copy decides (see reconcileHeld). */
  let checkHeld = false;
  const release = () => {
    if (phase === PHASE_HELD) phase = PHASE_ACTIVE;
    else if (phase === PHASE_HELD_FAILED) phase = PHASE_ACTIVE_FAILED;
    else if (phase === PHASE_LOADING_HELD) phase = PHASE_LOADING;
    toldGone = false;
    clearHoldTimer();
    waiting = null; // from before the hold: what came with its end is newer
  };
  const enterStopped = () => {
    phase = PHASE_STOPPED;
    waiting = null;
    clearUploadTimer();
    clearHoldTimer();
    toldGone = false;
  };

  /** The last refused upload was over the online limit (job 376: the note then points at Trash). */
  let lastTooBig = false;

  /** What `u`'s changes count from: the last of its saves on their way that got in, else (or when that one's boards weren't kept) its base. */
  const countsFrom = (u: Unsent, saves?: Saves) => {
    const got = u.tried.filter((t) => landed(saves, { client: u.client, n: t.n })).at(-1);
    return got?.until !== undefined && landed(saves, { client: u.client, n: got.until }) ? undefined : got?.ws;
  };
  /** The person's own boards online that this page's changes are counted from, given the saves a version holds. */
  const agreed = (saves?: Saves): Workspace => {
    const mine = maybe.filter((t) => landed(saves, { client: opts.client, n: t.n })).at(-1);
    if (mine) return own(mine.ws);
    let from = online ? own(online.ws) : NOTHING;
    for (const u of adopted) {
      const got = landed(saves, u) ? u.mine : countsFrom(u, saves);
      if (got) from = own(mergeWorkspaces(u.base ?? NOTHING, got, from));
    }
    return from;
  };
  const withUnsent = (from: Workspace, left: Unsent[], saves?: Saves) => left.reduce((ws, u) => mergeWorkspaces(countsFrom(u, saves) ?? u.base ?? NOTHING, u.mine, ws), from);

  /** The device had no room for the last note of unsent changes. */
  let noRoom = false;
  /** Everything here is online: nothing is kept for later, of this page or those closed. */
  function allOnline() {
    opts.unsent?.sent();
    opts.unsent?.drop(adopted.map((u) => u.key));
    adopted = [];
  }
  /** Keeps on the device what isn't online yet, as save `n` (nothing left: takes it away). */
  function noteUnsent(n = nextSave()) {
    if (!opts.unsent) return;
    noRoom = false;
    // (An unanswered save may have got in since that copy: what was undone after it is still a change.)
    if (fresh && !flight && !maybe.length && deepEqual(own(store.workspace()), online && own(online.ws))) return allOnline();
    if (!madeHere && !flight?.made) return opts.unsent.sent();
    // Changes left by closed pages stay noted as they are until they are online (they may have got
    // in already, which only their own save numbers tell): this page's count from those.
    const from = adopted.length ? withUnsent(agreed(), adopted) : agreed();
    const mine = own(store.workspace());
    // The very boards of the last save sent are that save. Not of an earlier one: the number says
    // every save up to it is in these boards, and one sent since may hold something else.
    const last = maybe.at(-1);
    const as = last && deepEqual(last.ws, mine) ? last.n : n;
    // The first and the last of the other unanswered saves: something undone since must stay undone if one got in.
    // simple: with others between those (no answer several times in a row) only these two are known. If one
    // between got in, what is here counts from before them all: nothing here is lost, but what was undone since may be back.
    const others = maybe.filter((t) => t.n !== as);
    const tried = others.filter((_, i) => i === 0 || i === others.length - 1);
    if (deepEqual(from, mine) && tried.every((t) => deepEqual(t.ws, mine))) return opts.unsent.sent();
    const all = [from, mine, ...tried.map((t) => t.ws)];
    const [base, now, ...sent] = from === NOTHING ? all : changesOnly(...all);
    noRoom = !opts.unsent.keep(as, from === NOTHING ? null : base, now, tried.map((t, i) => ({ n: t.n, ws: sent[i], ...(i === 0 && others.length > 2 ? { until: others[1].n } : {}) })));
  }

  /** Changes left on this device by pages since closed: put into the boards here, or dropped when `saves` has them. */
  function takeUnsent(into: Workspace, pages: ReadonlySet<string> | undefined, saves?: Saves): Workspace {
    const known = new Set(adopted.map((u) => u.key));
    const left = opts.unsent?.left(pages).filter((u) => !known.has(u.key)) ?? [];
    opts.unsent?.drop(left.filter((u) => landed(saves, u)).map((u) => u.key));
    const taken = left.filter((u) => !landed(saves, u));
    if (!taken.length) return into;
    opts.onOwn?.(taken.flatMap((u) => Object.keys(u.mine.boards)));
    adopted = [...adopted, ...taken.map((u) => ({ ...u, base: countsFrom(u, saves) ?? u.base }))];
    madeHere = true;
    return withUnsent(into, taken, saves);
  }
  /** Changes of closed pages that couldn't be taken when asked (see pickUp), now that nothing is in the way. */
  function takeOwed() {
    if (!owed || !isReady() || isHeld() || checkHeld || flight || waiting || unconfirmed || isGestureBusy(store)) return;
    const pages = owed;
    owed = null;
    const now = own(store.workspace());
    const next = takeUnsent(now, pages, lastSaves);
    if (next === now) return;
    if (!deepEqual(next, now)) show(next);
    schedule();
  }
  /** Boards that became this person's own here (made while it wasn't known which are shared) are changes of theirs. */
  const newlyOwn = () => {
    if (online && Object.keys(own(store.workspace()).boards).some((id) => !online!.ws.boards[id])) madeHere = true;
  };

  /** What to save over `latest`: this page's changes on top of it. */
  function combine(latest: Latest | null, sent: NonNullable<typeof flight>): string | null {
    // Sent just before this page began deleting the account: its marker must stay.
    if (latest?.deleting && phase === PHASE_STOPPED) return null;
    // Given up on (SAVE_WAIT_MS): what it counted from may have moved on.
    if (flight !== sent) return null;
    const got = latest?.data ? parse(latest.data) : null;
    if (latest?.data && !got) return null;
    if (!got) return (sent.data = serializeWorkspace(sent.ws));
    const theirs = own(got);
    const from = replaceOnline ? theirs : agreed(latest!.saves);
    // Tidying alone (job #148) never goes over a newer version.
    const next = sent.made || deepEqual(theirs, from) ? own(mergeWorkspaces(from, sent.ws, theirs)) : theirs;
    return (sent.data = deepEqual(next, got) && !readWorkspace(latest!.data)!.legacy ? latest!.data : serializeWorkspace(next));
  }

  function upload() {
    clearUploadTimer();
    if (phase === PHASE_STOPPED || isHeld()) return;
    const ws = store.workspace();
    const key = ownKey(ws);
    if (key === lastSynced) {
      madeHere = false;
      if (flight) noteUnsent();
      if (!isFailed() && !unconfirmed && !flight) {
        if (fresh) allOnline();
        opts.onSaveState?.('saved');
      }
      return;
    }
    const n = nextSave();
    noteUnsent(n);
    // One save at a time, and none while a newer version waits for a drag to end (it is combined
    // first) or while saves an older app left on this device are still going out.
    if (flight) flight.again = true;
    if (flight || waiting || unconfirmed) return;
    const mine = own(ws);
    const sent = (flight = { n, ws: mine, key, made: madeHere, edited: [...editedHere], adopted, data: serializeWorkspace(mine), again: false });
    if (!deepEqual(maybe.at(-1)?.ws, mine)) maybe.push({ n, ws: mine });
    synced(key);
    editedHere.clear();
    const also = Object.fromEntries([...adopted].sort((a, b) => a.n - b.n).map((u) => [u.client, u.n]));
    const giveUp = setTimeout(() => flight === sent && notSaved(sent, { code: 'unavailable' }), SAVE_WAIT_MS);
    onItsWay = remote
      .write({ data: sent.data, client: opts.client, save: n, ...(adopted.length ? { also } : {}) }, (latest) => combine(latest, sent))
      .then(
        (res) => flight === sent && saved(sent, res ?? { data: '' }),
        (e: { code?: string }) => flight === sent && notSaved(sent, e),
      )
      .then(() => clearTimeout(giveUp));
  }

  function saved(sent: NonNullable<typeof flight>, res: Written) {
    opts.unsent?.sent(sent.n);
    opts.unsent?.drop(sent.adopted.map((u) => u.key));
    flight = null;
    if (phase === PHASE_STOPPED) return;
    savedHere = true;
    replaceOnline = false;
    adopted = adopted.filter((u) => !sent.adopted.includes(u));
    maybe = [];
    setFailed(false);
    lastTooBig = false;
    noteHeld(null);
    wentOver = Math.max(wentOver, res.readAt ?? -Infinity);
    if (waiting?.at !== undefined && waiting.at <= wentOver) waiting = null;
    online = { ws: sent.ws, key: sent.key };
    // What others saved meanwhile came with it (a version that arrived since has it too).
    const ws = res.data ? parse(res.data) : sent.ws;
    if (ws && !waiting && !deepEqual(own(ws), sent.ws)) waiting = { ws };
    if (waiting) {
      if (!isGestureBusy(store) && !isHeld()) takeWaiting();
      return;
    }
    if (isHeld()) return;
    if (owed && !isGestureBusy(store)) queueMicrotask(takeOwed);
    if (ownKey(store.workspace()) === lastSynced) {
      madeHere = false;
      opts.unsent?.sent();
    } else {
      noteUnsent();
      if (!timer) return schedule();
    }
    opts.onSaveState?.(timer ? 'saving' : 'saved');
  }

  function notSaved(sent: NonNullable<typeof flight>, e: { code?: string } | undefined) {
    flight = null;
    if (phase === PHASE_STOPPED) return;
    madeHere ||= sent.made;
    lastSynced = null;
    sent.edited.forEach((id) => editedHere.add(id));
    if (e?.code === 'unreadable') return unreadable();
    const passing = PASSING.includes(e?.code ?? '');
    // Nowhere to keep them (the device's storage is full): said so, though it goes on trying.
    if (passing && noRoom) {
      setFailed(true);
      opts.onSaveState?.('failed');
    }
    if (!passing) {
      // Not saved online: the next change tries again.
      maybe = maybe.filter((t) => t.n !== sent.n);
      lastTooBig = overLimit(sent.data);
      setFailed(true);
      opts.onSaveState?.('failed');
    }
    if (isHeld()) return;
    if (waiting && !isGestureBusy(store)) return takeWaiting();
    if (owed) queueMicrotask(takeOwed);
    // No connection: again by itself (the note goes on saying "Saving…" or "Offline").
    if (passing && !timer) timer = setTimeout(upload, SYNC_RETRY_MS);
    else if (sent.again && !timer) schedule();
  }

  /** Combines the version waiting with what this page hasn't sent, shows it, and sends what is left. */
  function takeWaiting() {
    if (!waiting) return;
    const { ws, saves } = waiting;
    waiting = null;
    newlyOwn();
    const [theirs, now] = [own(ws), own(store.workspace())];
    const from = replaceOnline ? theirs : agreed(saves);
    replaceOnline = false;
    // Only what the person changed counts; tidying alone (job #148) is dropped for a newer version.
    const next = madeHere || deepEqual(theirs, from) ? own(mergeWorkspaces(from, now, theirs)) : theirs;
    const landedNow = adopted.filter((u) => landed(saves, u));
    opts.unsent?.drop(landedNow.map((u) => u.key));
    adopted = adopted.filter((u) => !landedNow.includes(u)).map((u) => ({ ...u, base: countsFrom(u, saves) ?? u.base }));
    maybe = maybe.filter((t) => !landed(saves, { client: opts.client, n: t.n }));
    const edited = [...editedHere];
    sawOnline(ws, ownKey(ws));
    if (!deepEqual(next, now)) show(next);
    if (owed) queueMicrotask(takeOwed);
    // (Unless showing it made the app tidy blocks: that goes up like any tidying.)
    if (deepEqual(own(store.workspace()), theirs)) {
      clearUploadTimer();
      synced(ownKey(store.workspace()));
      setFailed(false);
      lastTooBig = false;
      noteUnsent();
      return opts.onSaveState?.('saved');
    }
    edited.forEach((id) => editedHere.add(id));
    lastSynced = ownKey(ws);
    noteUnsent();
    // Refused as too big, and still so: it waits for the next change here, as before.
    if (isFailed() && lastTooBig && overLimit(serializeWorkspace(next))) return;
    if (timer) upload();
    else schedule();
  }

  function schedule() {
    if (!isReady()) return;
    if (isHeld()) {
      if (madeHere && ownKey(store.workspace()) !== lastSynced) holdChange();
      return;
    }
    // Opened from the offline copy: tidying alone waits for the server's copy, which may be newer.
    if (!fresh && !madeHere) return;
    clearUploadTimer();
    timer = setTimeout(upload, SYNC_DELAY);
    if (!isFailed()) opts.onSaveState?.('saving');
  }

  const unsubscribe = store.subscribe(() => {
    const changed = boardsChanged();
    const tidied = store.tidies() !== seenTidies;
    seenTidies = store.tidies();
    if (changed === 'own' && !tidied && !applying) madeHere = true;
    // The drag a newer version waited for is over: its drop is combined with that version.
    if (waiting && !flight && !applying && !isGestureBusy(store) && !isHeld()) return takeWaiting();
    if (changed && !applying) {
      if (changed === 'other' && isReady()) newlyOwn();
      schedule();
    }
    if (owed) takeOwed();
  });

  /**
   * Reads an online version; if it can't be read, stops syncing and reports it. A single board
   * saved by an older version of the app only stands for the home board: the other boards are kept,
   * except on first load, when the online copy wins outright (boards left on this device may be
   * another account's).
   */
  function read(data: string) {
    const ws = parse(data);
    if (!ws) unreadable();
    return ws;
  }
  function parse(data: string): Workspace | null {
    const got = readWorkspace(data);
    if (!got || !got.legacy || isLoading()) return got?.ws ?? null;
    const ws = online?.ws ?? store.workspace();
    return { ...ws, boards: { ...ws.boards, [ws.home]: got.ws.boards[HOME_ID] } };
  }
  function unreadable() {
    enterStopped();
    opts.onError(new Error('The online board could not be read.'));
  }

  /** An online copy has been seen, so "none" later means it was deleted. */
  let seen = false;
  /** Opened from saves not yet on the server (`pending`), and no version has come since. */
  let unconfirmed = false;

  /**
   * Deals with account-deletion markers (review 137-A H5): holds uploads while another page deletes
   * the account, starts the 10½-minute safety timeout for a marker left behind, reports when done,
   * and releases the hold if deleting fails and the boards come back. Returns `undefined` when the
   * snapshot was fully handled; otherwise returns the document to keep processing.
   */
  function handleDeletingMarker(got: RemoteDoc | null): RemoteDoc | null | undefined {
    if (got?.deleting) {
      const marker = got;
      // This page's own marker, from deleting that failed: as if there were no online boards, so this
      // page's go back (the rules let only it do that).
      if (marker.deleting === 'started' && marker.client === opts.client) return null;
      // Another page is deleting the account (or did, or got as far as the sign-in): this page's
      // changes wait, and it isn't signed out, since the deleting may yet fail.
      clearUploadTimer();
      const inIt = marker.deleting === 'started' && marker.data ? readWorkspace(marker.data)?.ws : null;
      heldOn = inIt ? heldHash(inIt) : null;
      const wasReady = isReady();
      if (phase === PHASE_LOADING) phase = PHASE_LOADING_HELD;
      else if (phase === PHASE_ACTIVE) phase = PHASE_HELD;
      else if (phase === PHASE_ACTIVE_FAILED) phase = PHASE_HELD_FAILED;
      const waitsHere = wasReady && madeHere && ownKey(store.workspace()) !== lastSynced;
      if (waitsHere) holdChange();
      if (marker.deleting === 'done' || !marker.data) {
        clearHoldTimer();
        if (!wasReady) {
          phase = PHASE_HELD;
          opts.onReady();
        }
        if (marker.deleting === 'started' || toldGone) return undefined;
        toldGone = true;
        opts.onGone?.();
        return undefined;
      }
      // Left over 10 minutes, its page is taken to have closed part-way: the boards go back online.
      // Only once the server has it (this device's offline copy may be out of date).
      if (!holdTimer && !marker.cached)
        holdTimer = setTimeout(() => {
          release();
          lastSynced = null;
          upload();
        }, DELETING_WAIT_MS);
      // The boards in it are shown as any version arriving, unless a change made here waits to go (it is newer).
      if (waitsHere) return undefined;
      return marker;
    }
    if (isHeld() && got) {
      // The deleting failed and the boards are back: a change made here meanwhile is the newest.
      release();
      if (madeHere) {
        lastSynced = null;
        upload();
        return undefined;
      }
      if (!isFailed()) opts.onSaveState?.('saved');
    }
    return got;
  }

  /**
   * Reconciles changes held back on this device (opts.heldBase) once the server's own copy arrives
   * after opening from an offline copy (review 181-A H1). Returns true when handled.
   */
  function reconcileHeld(doc: RemoteDoc | null): boolean {
    if (!checkHeld || !doc?.data || doc.cached || doc.pending) return false;
    checkHeld = false;
    fresh = seen = true;
    const ws = read(doc.data);
    if (!ws) return true;
    const key = ownKey(ws);
    const same = heldHash(ws) === heldBase;
    if (!same) noteHeld(null);
    if (same || madeHere) {
      // This device's copy is newer: it goes as soon as it may.
      synced(key);
      sawOnline(ws, key);
      keepHere(ws, doc.saves);
      if (isHeld()) holdChange();
      else schedule();
      return true;
    }
    synced(key);
    sawOnline(ws, key);
    showFirst(ws, doc.saves);
    return true;
  }

  /** This device's copy stays over the online one `ws` (changes held back, 181-A H1), with any left by closed pages. */
  function keepHere(ws: Workspace, saves?: Saves) {
    const now = own(store.workspace());
    const next = takeUnsent(now, opts.openPages, saves);
    if (next !== now) show(next);
    madeHere = true;
    for (const [id, b] of Object.entries(store.workspace().boards)) if (!deepEqual(b, ws.boards[id])) editedHere.add(id);
  }

  /** The online boards `ws` win over this device's copy, with the changes left here by closed pages put in. */
  function showFirst(ws: Workspace, saves?: Saves) {
    const next = takeUnsent(own(ws), opts.openPages, saves);
    show(next);
    if (!madeHere) return;
    if (!overLimit(serializeWorkspace(own(store.workspace())))) return schedule();
    // Too big to go online: said straight away (job 94), and the next change tries.
    lastTooBig = true;
    setFailed(true);
    opts.onSaveState?.('failed');
  }

  /** First snapshot from the online copy: hydrates the store, handles heldBase and pending/overLimit checks, and fires onReady. */
  function handleFirstLoad(doc: RemoteDoc | null) {
    const nextPhase = phase === PHASE_LOADING_HELD ? PHASE_HELD : PHASE_ACTIVE;
    if (!doc) {
      phase = nextPhase;
      const now = own(store.workspace());
      const next = takeUnsent(now, opts.openPages);
      if (!deepEqual(next, now)) show(next);
      upload();
      return opts.onReady();
    }
    const ws = read(doc.data);
    if (!ws) return;
    phase = nextPhase;
    const key = ownKey(ws);
    synced(key);
    sawOnline(ws, key);
    sharedBefore = new Set(Object.keys(store.workspace().boards).filter(isShared));
    // Changes a page here made while the account was being deleted elsewhere (review 181-A H1).
    // Only this device's offline copy so far: this device's boards stay until the server's copy decides.
    if (heldBase !== null && (doc.cached || doc.pending)) {
      checkHeld = true;
      return opts.onReady();
    }
    // Made on these very boards: this device's copy is newer, and goes online as soon as it may.
    if (heldBase !== null && heldBase === heldHash(ws)) {
      keepHere(ws, doc.saves);
      if (isHeld()) holdChange();
      else schedule();
      return opts.onReady();
    }
    // Changed online since: they win, as on any open.
    noteHeld(null);
    showFirst(ws, doc.saves);
    // Opened from saves not on the server yet (job 92): "Saving…" until they are.
    unconfirmed = Boolean(doc.pending);
    // Over the online limit they will be refused (job 94): shown as a refused upload straight away,
    // kept here, and the next change tries again.
    if (unconfirmed && overLimit(doc.data)) {
      clearUploadTimer();
      // The server never had them, so this page's changes count from nothing: all of its boards go.
      synced(null);
      online = null;
      replaceOnline = true;
      madeHere = true;
      unconfirmed = false;
      lastTooBig = true;
      setFailed(true);
      opts.onSaveState?.('failed');
    } else if (unconfirmed) opts.onSaveState?.('saving');
    return opts.onReady();
  }

  /** Steady-state online update: resolves conflicts with local edits, defers during gestures, and sends deferred tidying. */
  function handleRemoteUpdate(doc: RemoteDoc | null, nowFresh: boolean) {
    const wasUnconfirmed = unconfirmed;
    unconfirmed = false;
    // Those saves were refused and there is no online board: upload this page's boards (once), so a
    // refusal shows as with any upload.
    if (!doc && wasUnconfirmed) {
      lastSynced = null;
      return upload();
    }
    // The server's copy has come and is the one this page opened from: tidying done here meanwhile is sent now.
    const sendTidying = () => {
      if (nowFresh && ownKey(store.workspace()) !== lastSynced) schedule();
    };
    // Ignore our own saves coming back, and versions a save of this page already went over.
    // One from before syncing started again on this page (signed out and in) is news like any other.
    const ours = doc?.client === opts.client && (doc.saves ? doc.saves[opts.client] >= firstSave : savedHere || !!flight);
    if (!doc || ours || (doc.at !== undefined && doc.at <= wentOver)) return sendTidying();
    const ws = read(doc.data);
    if (!ws) return;
    waiting = { ws, at: doc.at, saves: doc.saves };
    if (!flight && !isGestureBusy(store)) takeWaiting();
  }

  const stopWatching = remote.watch((got) => {
    if (phase === PHASE_STOPPED) return;
    if (got?.saves) lastSaves = got.saves;
    const doc = handleDeletingMarker(got);
    if (doc === undefined) return;
    const nowFresh = !fresh && !doc?.cached;
    // (not once syncing has stopped, on boards that can't be read)
    const tellFresh = () => {
      if (nowFresh && isReady()) opts.onFresh?.();
    };
    if (reconcileHeld(doc)) return tellFresh();
    if (nowFresh) fresh = true;
    // Only a version the server has counts: one only on this device may yet be refused.
    if (doc) {
      if (!doc.pending) seen = true;
    } else if (seen) {
      enterStopped();
      return opts.onGone?.();
    }
    if (isLoading()) handleFirstLoad(doc);
    else handleRemoteUpdate(doc, nowFresh);
    tellFresh();
  }, opts.onError);

  return {
    /** Whether the last refused upload of the person's own boards (with Trash) was over the online limit. */
    tooBig: () => lastTooBig,
    /** Upload any waiting change now (used when the page is closed). */
    flush() {
      if (timer) upload();
    },
    /** The save on its way, if any: resolves once it got through or failed. */
    sending: () => (flight ? onItsWay : null),
    /** The connection is back: a save waiting to be tried again goes now. */
    retry() {
      if (timer && isReady()) upload();
    },
    /** Takes in changes left on this device by pages closed since (`pages`: those still open). */
    pickUp(pages: ReadonlySet<string>) {
      owed = pages;
      takeOwed();
    },
    /** Which boards are shared changed without the store showing it: upload the person's own boards if they now differ. */
    sharedChanged() {
      if (!isReady() || takeOnline()) return;
      newlyOwn();
      if (ownKey(store.workspace()) !== lastSynced) schedule();
    },
    stop() {
      // Typed since the last save: kept for the next time this account opens here.
      if (isReady() && !isHeld()) noteUnsent();
      enterStopped();
      unsubscribe();
      stopWatching();
    },
  };
}
