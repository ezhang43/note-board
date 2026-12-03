import { deepEqual } from '../model/merge';
import { contentHash } from '../model/versions';
import { HOME_ID, asVersion, readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
import { isGestureBusy } from './gestureBusy';
import type { Store } from './store';

/**
 * Sync lifecycle phase:
 * - `Loading` / `LoadingHeld`: waiting for the first online snapshot (`LoadingHeld` is set mid-callback
 *   when a `deleting` marker arrives on first load, before `handleFirstLoad` completes).
 * - `Active` / `ActiveFailed`: first load finished; normal two-way sync (`ActiveFailed` stays set after
 *   a refused upload until a later upload succeeds, so versions from elsewhere are not applied meanwhile).
 * - `Held` / `HeldFailed`: another page is deleting the account (see RemoteDoc.deleting); uploads wait
 *   (`HeldFailed` preserves any prior refused upload so its banner and remote-ignore guard survive).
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
}

/** Where the online copy lives (Firestore in the app, a fake in tests). */
export interface Remote {
  /**
   * Calls `onChange` with each new version of the online copy, or null once it is certain
   * there is none yet. The first version may be `pending` (opening offline, or just after a
   * reload). Returns a function that stops watching.
   */
  watch(onChange: (doc: RemoteDoc | null) => void, onError: (e: unknown) => void): () => void;
  /** Resolves once saved online; rejects if the save was refused (stays pending while offline). */
  write(doc: RemoteDoc): Promise<void>;
}

/**
 * How saving online is going (see startSync's onSaveState). 'held': changes made here wait while
 * another page deletes the account (review 181-A H1).
 */
export type SaveState = 'saving' | 'saved' | 'failed' | 'held';

/** Wait this long after the last board change before uploading, so typing isn't sent on every key. */
export const SYNC_DELAY = 800;
/** The version the held-back-changes note is always written as (keep it: notes already on devices are; review 181-A H1). */
const HELD_NOTE_VERSION = 3;

/**
 * The most characters the online rules accept for the saved boards.
 * simple: copied from `boardText` in firestore.rules (900000), and must match it; change both together
 * (a unit test checks). Firestore's own 1 MiB per document (counted in bytes) isn't checked here.
 */
export const ONLINE_LIMIT = 900_000;

/** Whether `data` is longer than `limit` counted as the rules count it: in characters, so an emoji is one (`.length` is never below that count, so most text skips the count). */
export const overLimit = (data: string, limit = ONLINE_LIMIT) => data.length > limit && [...data].length > limit;

/**
 * How long another page's 'started' marker holds this page's uploads back: after it, that page is
 * taken to have closed part-way and the boards go online again. The online rules allow that 10 minutes
 * after it was set (firestore.rules; a test checks they match). Counted from when it arrived, so this
 * device's clock doesn't matter.
 * simple: a page opened on a marker left behind long ago still waits this long.
 */
export const DELETING_WAIT_MS = 10.5 * 60_000;

/**
 * Keeps the store's board and the online copy the same. The first online version wins over
 * this device's board; if there is no online copy yet, this device's board is uploaded.
 * After that, the most recent change wins on every device: a change made here that hasn't been
 * uploaded yet (or a drop made after another device saved) wins over the other device's version.
 * An online copy this page can't read (damaged, or saved by a newer version of the app) is
 * reported through onError and never shown or overwritten; syncing stops until the page reloads.
 */
export function startSync(
  store: Store,
  remote: Remote,
  opts: {
    client: string;
    onReady: () => void;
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
  },
) {
  const isShared = opts.isShared ?? (() => false);
  /** This person's own boards: every board but the shared ones, plus Trash. */
  const own = (ws: Workspace): Workspace => ({
    home: ws.home,
    boards: Object.fromEntries(Object.entries(ws.boards).filter(([id]) => id === ws.home || !isShared(id))),
    ...(ws.trash && Object.keys(ws.trash).length ? { trash: ws.trash } : {}),
  });
  const ownData = (ws: Workspace) => serializeWorkspace(own(ws));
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
  /** An online version that arrived mid-drag: applied once the drag is over. */
  let waiting: Workspace | null = null;
  /** The person's own boards here (as ownKey) when `waiting` arrived. */
  let waitingFrom = '';
  let lastBoards = store.workspace().boards;
  let lastTrash = store.workspace().trash;
  /**
   * Which of those boards were shared (once the first online version has come: until then the
   * sharing that answers isShared may not be set up yet, and no change counts as made here).
   */
  let sharedBefore = new Set<string>();
  /**
   * The online copy of the person's own boards as last received from another page (all its boards,
   * the ones shared here too) or sent from here, and its key as `lastSynced` had it then (review
   * 137-A M3). `editedHere`: boards the person changed on this page since.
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

  function upload() {
    clearUploadTimer();
    // A newer version waits for a drag to end: this device's boards are older (the drag's own
    // change, if it makes one, is sent after it).
    if (phase === PHASE_STOPPED || waiting || isHeld()) return;
    const ws = store.workspace();
    const key = ownKey(ws);
    if (key === lastSynced) {
      madeHere = false;
      if (!isFailed() && !unconfirmed) opts.onSaveState?.('saved');
      return;
    }
    synced(key);
    sawOnline(own(ws), key);
    const data = ownData(ws);
    remote.write({ data, client: opts.client }).then(
      () => {
        // Saved, unless syncing stopped meanwhile (job 172) or a newer version was sent since. The
        // online copy is this page's again even while a new change waits (review 137-A M5: a change
        // typed and taken back left "failed" on for good); "Saved" waits for that change.
        if (phase === PHASE_STOPPED || lastSynced !== key) return;
        setFailed(false);
        lastTooBig = false;
        noteHeld(null);
        opts.onSaveState?.(timer ? 'saving' : 'saved');
      },
      () => {
        // Not saved online: the next change tries again.
        if (phase === PHASE_STOPPED) return;
        if (lastSynced === key) lastSynced = null;
        lastTooBig = overLimit(data);
        setFailed(true);
        opts.onSaveState?.('failed');
      },
    );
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
    if (waiting && !isGestureBusy(store)) {
      const remoteWs = waiting;
      waiting = null;
      // A change to the person's own boards made here during the drag (its drop, or one made while it
      // went on, as a resize can) is newer than the waiting version: it wins and is uploaded.
      // Otherwise (a shared board changed, or blocks were only tidied) the waiting one is shown.
      if (!madeHere || ownKey(store.workspace()) === waitingFrom) return show(remoteWs);
      return schedule();
    }
    if (changed) schedule();
  });

  /**
   * Reads an online version; if it can't be read, stops syncing and reports it. A single board
   * saved by an older version of the app only stands for the home board: the other boards are kept,
   * except on first load, when the online copy wins outright (boards left on this device may be
   * another account's).
   */
  function read(data: string) {
    const got = readWorkspace(data);
    if (got && (!got.legacy || isLoading())) return got.ws;
    if (got) {
      const ws = store.workspace();
      return { ...ws, boards: { ...ws.boards, [ws.home]: got.ws.boards[HOME_ID] } };
    }
    enterStopped();
    opts.onError(new Error('The online board could not be read.'));
    return null;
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
      madeHere = true;
      if (isHeld()) holdChange();
      else schedule();
      return true;
    }
    synced(key);
    sawOnline(ws, key);
    show(ws);
    return true;
  }

  /** First snapshot from the online copy: hydrates the store, handles heldBase and pending/overLimit checks, and fires onReady. */
  function handleFirstLoad(doc: RemoteDoc | null) {
    const nextPhase = phase === PHASE_LOADING_HELD ? PHASE_HELD : PHASE_ACTIVE;
    if (!doc) {
      phase = nextPhase;
      upload();
      return opts.onReady();
    }
    const ws = read(doc.data);
    if (!ws) return;
    phase = nextPhase;
    const key = ownKey(ws);
    synced(key);
    sharedBefore = new Set(Object.keys(store.workspace().boards).filter(isShared));
    // Changes a page here made while the account was being deleted elsewhere (review 181-A H1).
    // Only this device's offline copy so far: this device's boards stay until the server's copy decides.
    if (heldBase !== null && (doc.cached || doc.pending)) {
      checkHeld = true;
      return opts.onReady();
    }
    // Made on these very boards: this device's copy is newer, and goes online as soon as it may.
    if (heldBase !== null && heldBase === heldHash(ws)) {
      madeHere = true;
      if (isHeld()) holdChange();
      else schedule();
      return opts.onReady();
    }
    // Changed online since: they win, as on any open.
    noteHeld(null);
    sawOnline(ws, key);
    show(ws);
    // Opened from saves not on the server yet (job 92): "Saving…" until they are.
    unconfirmed = Boolean(doc.pending);
    // Over the online limit they will be refused (job 94): shown as a refused upload straight away,
    // kept here, and the next change tries again.
    if (unconfirmed && overLimit(doc.data)) {
      clearUploadTimer();
      synced(null);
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
    // Ignore our own uploads coming back, and everything while this device has unsaved changes.
    if (!doc || doc.client === opts.client || isFailed()) return sendTidying();
    const ws = read(doc.data);
    if (!ws) return;
    const data = ownKey(ws);
    sawOnline(ws, data);
    if (data === lastSynced) {
      if (wasUnconfirmed && !timer) opts.onSaveState?.('saved');
      return sendTidying();
    }
    // A change the person made here is still waiting to be uploaded: it is newer, so send it now
    // instead. Tidying alone isn't (job #148): it is dropped, and the arriving version is shown.
    if (timer && madeHere && ownKey(store.workspace()) !== lastSynced) return upload();
    if (timer) {
      clearUploadTimer();
      opts.onSaveState?.('saved');
    }
    synced(data);
    if (isGestureBusy(store)) {
      waiting = ws;
      waitingFrom = ownKey(store.workspace());
    } else show(ws);
  }

  const stopWatching = remote.watch((got) => {
    if (phase === PHASE_STOPPED) return;
    const doc = handleDeletingMarker(got);
    if (doc === undefined) return;
    if (reconcileHeld(doc)) return;
    const nowFresh = !fresh && !doc?.cached;
    if (nowFresh) fresh = true;
    // Only a version the server has counts: one only on this device may yet be refused.
    if (doc) {
      if (!doc.pending) seen = true;
    } else if (seen) {
      enterStopped();
      return opts.onGone?.();
    }
    if (isLoading()) return handleFirstLoad(doc);
    handleRemoteUpdate(doc, nowFresh);
  }, opts.onError);

  return {
    /** Whether the last refused upload of the person's own boards (with Trash) was over the online limit. */
    tooBig: () => lastTooBig,
    /** Upload any waiting change now (used when the page is closed). */
    flush() {
      if (timer) upload();
    },
    /** Which boards are shared changed without the store showing it: upload the person's own boards if they now differ. */
    sharedChanged() {
      if (!isReady() || takeOnline()) return;
      if (ownKey(store.workspace()) !== lastSynced) schedule();
    },
    stop() {
      enterStopped();
      unsubscribe();
      stopWatching();
    },
  };
}
