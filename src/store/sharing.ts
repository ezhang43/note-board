import { deepEqual, mergeBoardSets } from '../model/merge';
import { shownName } from '../model/board';
import { isId, type StorageLike } from '../model/persist';
import { boardCardKeys, boardsToShare, clashingBoards, groupBoardIds, joinLink, randomKey, readShare, savedByNewer, serializeShare } from '../model/sharing';
import type { Board } from '../model/types';
import { ARCHIVE_ID, offArchive, boardLinks, readWorkspace, type Workspace } from '../model/workspace';
import { NO_LINKS, type CollabBackend, type Links, type Member, type NewKeys, type Role, type ShareDoc } from './collab';
import { isGestureBusy } from './gestureBusy';
import { createShareComments } from './shareComments';
import { noteOwn, baseVersion, readBase, readOwn, readRemembered, saveBase, saveOwn, saveRemembered } from './shareStorage';
import type { Store } from './store';
import type { Remote, SaveState } from './sync';
import { SYNC_DELAY } from './syncLimits';
import type { ShareInfo } from './types';
import { saveSafetyVersion, type VersionStore } from './versions';

export { baseKey, boardsInKeptShares, commentsSeenKey, ownBoardsKey, sharesKey } from './shareStorage';

// Shared boards (owner request, 2026-10-05: several people editing at once). A shared board, with
// every board inside it, is kept online apart from its owner's other boards. Every page that has it
// keeps it in the store like any other board, and:
// - sends its changes a moment after they are made, combined (src/model/merge.ts) with whatever
//   others saved meanwhile, in one go on the server, so no one's change is overwritten;
// - combines changes others save into its own boards as they arrive (also with changes of its own
//   not sent yet).
// The version both sides last agreed on ("base") is kept on the device, so changes made offline,
// or before a reload, are still combined correctly later.

/**
 * Which boards the person's own-board sync (startSync) leaves alone: the shared ones (`shared`) and,
 * until `known()` says the shares are known, the boards that may be shared (main session check,
 * 2026-10-06): a board that came with a share kept on this device (`kept`, see boardsInKeptShares)
 * and, after the first online version, a board in none of the online versions, unless it was made on
 * this page since (Gemini review, 2026-12-29: held back too, a board made offline was gone for good
 * once the page closed) and isn't inside one that came with a share. Any other board here on first
 * load gives way to the online copy as usual (it may be another account's). Give sync `remote` in
 * place of the online copy: that is how this learns which boards the online copy has.
 */
export function ownBoardsGuard(store: Store, online: Remote, shared: (boardId: string) => boolean, kept: Set<string>, ownCopy?: (ws: Workspace, first: boolean) => void) {
  let known = false;
  /** The first online version (or "there is none") has been dealt with. */
  let loaded = false;
  /** Every board id in an online version seen here, uploaded from here on first load, or brought back by a backup since. */
  const seen = new Set<string>();
  /** Boards made on this page since the first online version: none of them can have come with a share. */
  const made = new Set<string>();
  const state = () => ({ boards: store.workspace().boards, outside: store.outsideChanges(), backups: store.backups() });
  let last = state();
  /**
   * Notes the boards made since it last looked. Boards from elsewhere come one arrival at a time, each counted by the
   * store; so is a backup of every board put in place here, but the boards it brings back are the person's own.
   */
  const look = () => {
    const now = state();
    const restored = now.backups !== last.backups;
    if (now.boards === last.boards) return void (last = now);
    if (loaded && !known && (restored || now.outside === last.outside))
      for (const id of Object.keys(now.boards)) if (!last.boards[id] && !kept.has(id)) (restored ? seen : made).add(id);
    last = now;
  };
  /**
   * Whether board `id` is inside one that came with a share, however deep, and may belong to that share. Only for
   * shares not open here (the list of them kept on this device is gone, say): an open one says itself which boards are its
   * own (`shared`), so a board on it that it doesn't count is the person's own, and would be lost if it were held back.
   * One that is also inside the person's other boards, however deep, doesn't (as for a share known here: see `own` in
   * startSharing), and a card on it that opens one of their own boards (`seen`) doesn't take that board in, nor what is inside it.
   */
  const insideKept = (id: string) => {
    const { boards } = store.workspace();
    /** `from` and every board inside them, not going into those `not` says no to. */
    const reach = (from: Iterable<string>, not: (id: string) => boolean) => {
      const out = new Set(from);
      for (const at of out) if (boards[at]) boardLinks(boards[at]).forEach((to) => !not(to) && out.add(to));
      return out;
    };
    const inShare = (at: string) => kept.has(at) || shared(at);
    const inside = reach([...kept].filter((at) => !shared(at)), (to) => seen.has(to) || shared(to));
    return inside.has(id) && !reach(Object.keys(boards).filter((at) => !inside.has(at) && !inShare(at)), inShare).has(id);
  };
  const remote: Remote = {
    // Boards first met in the copy a save goes over are the person's own too (code review 2026-12-23).
    write: (doc, combine) =>
      online.write(doc, (latest) => {
        if (!known && latest) Object.keys(readWorkspace(latest.data)?.ws.boards ?? {}).forEach((id) => seen.add(id));
        return combine(latest);
      }),
    watch: (onChange, onError) => {
      const unsubscribe = store.subscribe(look);
      const stop = online.watch((doc) => {
        const ws = doc && readWorkspace(doc.data)?.ws;
        if (!known) {
          // No online copy yet: this device's boards become it (but not ones that came with a share).
          if (!doc && !loaded) Object.keys(store.workspace().boards).forEach((id) => !kept.has(id) && seen.add(id));
          Object.keys(ws?.boards ?? {}).forEach((id) => seen.add(id));
        }
        // No share may hold one of its boards (whole-app review H4, see Sharing.ownCopy).
        if (ws) ownCopy?.(ws, !loaded);
        try {
          onChange(doc);
        } finally {
          look();
          loaded = true;
        }
      }, onError);
      return () => {
        unsubscribe();
        stop();
      };
    },
  };
  return {
    remote,
    /** Boards known to be the person's own (from changes a closed page left here). */
    own: (ids: string[]) => ids.forEach((id) => seen.add(id)),
    isShared: (id: string) => {
      if (known) return shared(id);
      look();
      return shared(id) || kept.has(id) || (loaded && !seen.has(id) && !(made.has(id) && !insideKept(id)));
    },
    known() {
      known = true;
    },
  };
}

/** A save that failed (no connection, say) is tried again after this long. */
const RETRY_MS = 5000;

/**
 * Upload lifecycle of a share:
 * - `idle`: no request in flight (`failed` stays true after a refused save until a later save succeeds).
 * - `uploading`: a save is in flight (`again` queues one follow-up save; `failed` keeps any prior refused banner until this save settles).
 * - `deleting`: the owner is deleting the share; nothing more is scheduled or sent (`inFlight` tracks an upload started before deleteShare so a failed delete restores `uploading`;
 *   `again` remembers a save is owed, from a change made or waiting, or an upload that failed, so a failed delete sends it then).
 */
type UploadState =
  | { kind: 'idle'; failed: boolean }
  | { kind: 'uploading'; again: boolean; failed: boolean }
  | { kind: 'deleting'; inFlight: boolean; again: boolean; failed: boolean };

interface Share {
  id: string;
  /** The shared board; null until known (first download on this device). */
  root: string | null;
  owner: boolean;
  ownerUid: string;
  links: Links;
  people: Member[];
  /** This person's role on it (job 161): from People, else as kept on this device; null while not known. Use roleOf. */
  role: Role | null;
  /** People has answered (or failed) at least once: a join waits for the role only until then. */
  heard: boolean;
  /** Lowered to Can comment or Can view on this page: a change of theirs put back is told about (once). */
  lowered: boolean;
  /** The boards as last agreed with the server (null: never downloaded here). */
  base: Record<string, Board> | null;
  baseRev: number;
  /** The first version has arrived (or one was kept on this device). */
  ready: boolean;
  /** A version that arrived mid-drag, applied once the drag is over. */
  waiting: ShareDoc | null;
  /** Refused because it was saved by a newer version of the app: it stays on the person's list. Only read while the share has no starting board. */
  unreadable: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  upload: UploadState;
  /** Every board card that came with a version of its data (see groupBoardIds). */
  cameWith: Set<string>;
  /** The boards as last seen in the store, to notice changes made here. */
  seen: Record<string, Board>;
  stops: (() => void)[];
  arrived: (() => void)[];
}

export interface SharingOptions {
  /** Identifies this open page. */
  client: string;
  /** Where the agreed versions are kept (localStorage). */
  storage: StorageLike | null;
  /** Once every shared board is in (or known from this device): the rest can start syncing. */
  onReady?: () => void;
  onSaveState?: (state: SaveState) => void;
  /** A message for the person (a board is no longer shared with them, say). */
  onNotice?: (text: string) => void;
  /** Version history in use, if on: a shared board going from this device is saved there first. */
  versions?: () => VersionStore | null;
}

export function startSharing(store: Store, backend: CollabBackend, opts: SharingOptions) {
  const shares = new Map<string, Share>();
  /**
   * Shares whose leave (this person's own) is on its way. The server saying they are off one can
   * come before the leave answers: that is the same leave, so it isn't sent again or shown as
   * "no longer shared with you", and the list of shares doesn't open it again meanwhile. A second
   * leave of it meanwhile (a double click) waits for the same one, and the server's list leaving one out
   * doesn't close it before the leave has answered (if the leave fails, nothing changes).
   */
  const leaving = new Map<string, Promise<void>>();
  /**
   * Shares left (or being left) here. A list of shares sent before the leave still names one, so it
   * isn't opened again until the server's list has stopped naming it (lists come in order, so one
   * naming it after that means they were added back), or its link is opened here.
   */
  const left = new Set<string>();
  let listLoaded = false;
  let readyFired = false;
  let applying = false;
  let stopped = false;
  /**
   * Boards seen here as this person's own: opened by a card on one of their own boards (one in no
   * share, home included). A board card put on a shared board never takes one of these into the
   * share (main session check, 2026-10-06): pasting or moving in a card to one of your boards only
   * opens it, for you. A sub-board made on a shared board is opened only from there, so it is never
   * one of these. Kept on the device (a card pasted offline is still not followed after a reload),
   * and noted only once the shares this device had are open, so their boards aren't taken for own.
   */
  const own = new Set<string>(readOwn(opts.storage, backend.me.uid));
  let noting = false;

  /** This person's role on share `s` (whoever shared it is always an editor); null while not known. */
  const roleOf = (s: Share): Role | null => (s.owner ? 'edit' : s.role);
  /** They may only view or comment on it (job 161): nothing of theirs is sent. */
  const readOnly = (s: Share) => roleOf(s) === 'view' || roleOf(s) === 'comment';

  /**
   * The boards that go with each share now (its board, the boards inside it, the ones it had); a
   * board in two goes with the first. Worked out again only when the boards or the shares change,
   * not at every screen update (a drag moves the pointer many times a second).
   */
  let groupCache: { ws: Workspace; key: unknown[]; groups: Map<string, string[]> } | null = null;
  function groups(): Map<string, string[]> {
    const ws = store.workspace();
    const key = [...shares.values()].flatMap((s) => [s.id, s.root, s.base]);
    const c = groupCache;
    if (c && c.ws === ws && c.key.length === key.length && c.key.every((k, i) => k === key[i])) return c.groups;
    const out = new Map<string, string[]>();
    const taken = new Set<string>();
    // A board in another share's data, or last seen in it here, is that share's, whichever share comes
    // first here (whole-app review M2: a board card pasted from one shared board onto another doesn't
    // move its board).
    const held = new Map<string, Share>();
    for (const o of shares.values()) for (const id of [...Object.keys(o.base ?? {}), ...Object.keys(o.seen)]) if (!held.has(id)) held.set(id, o);
    for (const s of shares.values()) {
      const others = new Set(taken);
      held.forEach((o, id) => o !== s && !s.base?.[id] && others.add(id));
      const ids = s.root && s.base ? groupBoardIds(ws, s.root, s.base, others, s.cameWith, own) : [];
      ids.forEach((id) => taken.add(id));
      out.set(s.id, ids);
    }
    if (noting) noteOwn(opts.storage, backend.me.uid, own, ws, taken);
    groupCache = { ws, key, groups: out };
    return out;
  }

  const idsOf = (s: Share): string[] => groups().get(s.id) ?? [];

  function boardsOf(s: Share): Record<string, Board> {
    const all = store.workspace().boards;
    return Object.fromEntries(idsOf(s).map((id) => [id, all[id]]));
  }

  const comments = createShareComments({
    backend,
    storage: opts.storage,
    workspace: () => store.workspace(),
    getShare: (id) => {
      const s = shares.get(id);
      return s ? { people: s.people, role: roleOf(s), boardIds: idsOf(s) } : null;
    },
    onChange: publish,
  });

  /**
   * Whether it has been said which shares this person has (job #33): by this device's kept list (read once, at
   * the start, whole and readable) or by the server. Until then, and while a share's boards aren't
   * known, the store restores nothing (see publish).
   */
  let said = false;

  let remembered = '';
  function remember() {
    if (stopped) return;
    remembered = saveRemembered(
      opts.storage,
      backend.me.uid,
      [...shares.values()].map((s) => ({ id: s.id, owner: s.owner, ownerUid: s.ownerUid, role: roleOf(s) })),
      remembered,
    );
  }

  /**
   * Boards in the share's data that may be taken here: never one with the id of a board of this
   * person's own (security review fix), since anyone it is shared with can save anything in it.
   * One exception: the first time the person who shared it gets it on a device, that device's old
   * copy of the board they shared (and the boards inside it) is taken over by the share.
   */
  function safeBoards(s: Share, boards: Record<string, Board>, root: string): Record<string, Board> {
    const ws = store.workspace();
    const held = [...idsOf(s), ...Object.keys(s.base ?? {})];
    if (s.owner && !s.base) {
      const others = new Set([...shares.values()].filter((o) => o !== s).flatMap(idsOf));
      held.push(...boardsToShare(ws, root, others));
    }
    const clash = clashingBoards(ws, boards, held);
    return clash.length ? Object.fromEntries(Object.entries(boards).filter(([id]) => !clash.includes(id))) : boards;
  }

  /** A version of the share's data is the agreed one now. */
  function agree(s: Share, boards: Record<string, Board>, rev: number) {
    s.base = boards;
    s.baseRev = rev;
    boardCardKeys(boards).forEach((k) => s.cameWith.add(k));
    saveBase(opts.storage, s.id, s.root, s.base, s.baseRev);
  }

  /** The share can't be used here (security review fix): it holds nothing, and a join waiting on it fails. */
  function refuse(s: Share, unreadable: boolean) {
    s.root = null;
    s.unreadable = unreadable;
    s.ready = true;
    s.arrived.splice(0).forEach((fn) => fn());
    publish();
    checkReady();
  }

  /** Puts the boards in `next` into the store, removing those of `now` it lacks. */
  function applyBoards(now: Record<string, Board>, next: Record<string, Board>) {
    const changes: Record<string, Board | null> = {};
    // Compared with the store's copy, which a share not yet set up here doesn't count as its own:
    // the same board isn't replaced, which would clear its undo history (review 137-A L1).
    const here = store.workspace().boards;
    for (const [id, b] of Object.entries(next)) if (!deepEqual(b, here[id])) changes[id] = b;
    for (const id of Object.keys(now)) if (!next[id]) changes[id] = null;
    if (!Object.keys(changes).length) return;
    applying = true;
    try {
      store.replaceBoards(changes);
    } finally {
      applying = false;
    }
  }

  function publish() {
    const infos: ShareInfo[] = [...shares.values()]
      .filter((s) => s.root && s.ready)
      .map((s) => {
        const role = roleOf(s);
        return {
          id: s.id,
          root: s.root!,
          boards: idsOf(s),
          owner: s.owner,
          ownerUid: s.ownerUid,
          people: s.people,
          links: s.links,
          ...(role ? { role } : {}),
          comments: comments.commentsOf(s.id),
          seen: comments.seenOf(s.id),
        };
      });
    const known = said && [...shares.values()].every((s) => s.ready);
    const ui = store.getState().ui;
    if (!deepEqual(infos, ui.shares) || known !== ui.sharesKnown) store.setShares(infos, known);
  }

  function report() {
    // Stopped (signed out, another person): uploads finishing late are no one's to show (job 172).
    if (stopped) return;
    const all = [...shares.values()];
    opts.onSaveState?.(
      all.some((s) => s.upload.kind !== 'deleting' && s.upload.failed)
        ? 'failed'
        : all.some((s) => s.timer || s.upload.kind === 'uploading' || (s.upload.kind === 'deleting' && s.upload.again))
          ? 'saving'
          : 'saved',
    );
  }

  function checkReady() {
    if (readyFired || !listLoaded || [...shares.values()].some((s) => !s.ready)) return;
    readyFired = true;
    opts.onReady?.();
  }

  function schedule(s: Share) {
    if (stopped) return;
    // Owed until the delete answers: sent then if it fails (weekly review 2026-11-29, item 8).
    if (s.upload.kind === 'deleting') {
      s.upload.again = true;
      return report();
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(() => upload(s), SYNC_DELAY);
    report();
  }

  /** Sends this page's changes, combined on the server with whatever is there now. */
  function upload(s: Share) {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (!s.ready || !s.root || !s.base || s.upload.kind === 'deleting' || stopped || !shares.has(s.id)) return report();
    if (s.upload.kind === 'uploading') {
      s.upload.again = true;
      return;
    }
    // After one on its way has landed (so what it saved isn't taken back here).
    if (readOnly(s)) return putBack(s);
    const root = s.root;
    const base = s.base;
    const sent = boardsOf(s);
    // Its starting board isn't here (gone from this device): sending would delete it, with every
    // board in it, for everyone. The share's own version comes back with the next one received.
    if (!sent[root]) return report();
    s.upload = { kind: 'uploading', again: false, failed: s.upload.failed };
    report();
    s.seen = sent;
    backend
      .updateShare(
        s.id,
        (latest) => {
          const got = readShare(latest);
          // Online boards this page can't read (damaged, another format, or saved by a newer app) are never overwritten.
          if (!got) return null;
          const merged = mergeBoardSets(base, sent, got.boards);
          return deepEqual(merged, got.boards) ? null : serializeShare(root, merged);
        },
        opts.client,
      )
      .then(
        (after) => {
          const again = s.upload.kind === 'uploading' && s.upload.again;
          s.upload = s.upload.kind === 'deleting' ? { kind: 'deleting', inFlight: false, again: s.upload.again, failed: false } : { kind: 'idle', failed: false };
          const got = readShare(after.data);
          if (got && after.rev > s.baseRev && shares.has(s.id)) {
            const boards = safeBoards(s, got.boards, root);
            agree(s, boards, after.rev);
            // Others' changes that came with it, on top of anything typed here since.
            const now = boardsOf(s);
            applyBoards(now, mergeBoardSets(sent, now, boards));
            s.seen = boardsOf(s);
          }
          if (again) upload(s);
          report();
        },
        (e: { code?: string }) => {
          const again = s.upload.kind === 'uploading' && s.upload.again;
          const deleting = s.upload.kind === 'deleting';
          // Refused since this person can now only view or comment (lowered while it was on its way).
          if (readOnly(s)) {
            s.upload = deleting ? { kind: 'deleting', inFlight: false, again: false, failed: false } : { kind: 'idle', failed: false };
            return putBack(s);
          }
          // Refused (too big, say, in characters or in bytes: review 137-A L3): the red banner, and the
          // next change tries again (trying the same save again would only be refused again). No
          // connection: it tries again quietly.
          // (Firestore's failed-precondition and resource-exhausted can pass: saves clashing, a rate limit.)
          const failed = e?.code === 'permission-denied' || e?.code === 'invalid-argument';
          // While deleting, a retry (no connection) or a change made meanwhile is owed if the delete fails.
          s.upload = s.upload.kind === 'deleting' ? { kind: 'deleting', inFlight: false, again: s.upload.again || !failed, failed } : { kind: 'idle', failed };
          // A change made while this one was on its way is a new version: it is tried once.
          if (!deleting && failed && again && !s.timer && shares.has(s.id)) schedule(s);
          if (!deleting && !failed && !s.timer && shares.has(s.id)) s.timer = setTimeout(() => upload(s), RETRY_MS);
          report();
        },
      );
  }

  /**
   * A share this person may only view or comment on (job 161) sends nothing. A change made here (as
   * an editor, just before being lowered, say) is put back as the server has it, kept in Version
   * history first, and the person is told; it isn't tried again.
   */
  function putBack(s: Share) {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    if (s.upload.kind !== 'deleting') s.upload = { kind: 'idle', failed: false };
    const now = boardsOf(s);
    if (s.root && s.base?.[s.root] && !deepEqual(now, s.base)) {
      const name = shownName(s.base[s.root].name);
      const versions = opts.versions?.();
      // The boards are read for the version at once, before they are put back. The notice says it is
      // kept only once it was (not over Version history's size limit, not refused).
      const saving = versions ? saveSafetyVersion(store, versions, Date.now) : Promise.resolve(false);
      applyBoards(now, s.base);
      s.seen = boardsOf(s);
      const can = roleOf(s) === 'comment' ? 'comment on' : 'view';
      if (s.lowered) void saving.then((kept) => !stopped && opts.onNotice?.(`Your last change to “${name}” wasn’t saved: you can only ${can} it now.${kept ? ' It’s kept in Version history.' : ''}`));
      s.lowered = false;
    }
    report();
  }

  /** A new version arrived from the server. */
  function received(s: Share, doc: ShareDoc | null) {
    if (stopped) return;
    // Someone else's share now (security review fix): this one was deleted and its id used again.
    if (!doc || (s.ownerUid && doc.owner !== s.ownerUid)) return gone(s, 'deleted');
    s.owner = doc.owner === backend.me.uid;
    s.ownerUid = doc.owner;
    if (doc.links !== undefined) s.links = doc.links;
    remember();
    const now = boardsOf(s);
    // Its starting board missing here (gone from this device while the page was closed, say): the
    // share's version is taken again, rather than its deletion sent to everyone.
    const missing = !s.root || !now[s.root];
    if (doc.rev > s.baseRev || !s.base || missing) {
      const got = readShare(doc.data);
      if (got && isGestureBusy(store)) {
        s.waiting = doc;
        return;
      }
      // Only boards in the share's data, never one of this person's own, and its starting board must
      // be one of them (security review fix: whatever is saved online can't take this person's boards).
      const boards = got && isId(doc.root) ? safeBoards(s, got.boards, doc.root) : {};
      // A version this app can't read (damaged, the old single-board format, another version) or
      // without its starting board: one it had before stays as it was (anyone it is shared with can
      // save anything in it); one never opened here can't be used (whole-app review H2: waiting on it
      // held back the person's own boards for good). Only one saved by a newer version of the app is
      // kept on the person's list for an updated app (job 98).
      if (!isId(doc.root) || !boards[doc.root] || (s.root && doc.root !== s.root)) {
        if (!s.base) refuse(s, savedByNewer(doc.data));
        return;
      }
      const next = s.base && !missing ? mergeBoardSets(s.base, now, boards) : boards;
      s.root = doc.root;
      agree(s, boards, doc.rev);
      applyBoards(now, next);
    } else if (doc.root !== s.root) return;
    s.seen = boardsOf(s);
    // Changes made here (now, or before a reload) that the server doesn't have yet.
    if (!deepEqual(s.seen, s.base)) schedule(s);
    s.ready = true;
    s.arrived.splice(0).forEach((fn) => fn());
    publish();
    checkReady();
  }

  /**
   * Every leave of share `id` sent from here. 'own': this person's own (the Share panel, a damaged
   * link), sent once (see `leaving`), with one retry if it fails after its boards have already gone
   * from here. 'retry': that retry. 'clean-up': off their list after the share went (removed or
   * deleted); it joins their own leave if one is on its way, and is otherwise sent once, as before
   * (not kept as their own leave: that would hide a later "no longer shared with you" note).
   */
  function sendLeave(id: string, kind: 'own' | 'retry' | 'clean-up' = 'own', share?: Share): Promise<void> {
    const sent = leaving.get(id);
    if (sent) return sent;
    if (kind === 'clean-up') return backend.leave(id);
    left.add(id);
    const leave = backend.leave(id).then(
      () => {
        // `share`'s boards go before the leave stops counting as on its way, so the server's word that
        // they are off it, arriving in between, isn't taken for a removal (a second leave and a note).
        try {
          if (share) gone(share, 'left');
        } finally {
          leaving.delete(id);
        }
      },
      (e) => {
        leaving.delete(id);
        left.delete(id);
        // Its boards have already gone from here (gone() left the clean-up leave to this one, or a
        // damaged link's): try it once more (not after signing out).
        if (kind === 'own' && !shares.has(id) && !stopped) sendLeave(id, 'retry').catch(() => {});
        throw e;
      },
    );
    leaving.set(id, leave);
    return leave;
  }

  /** The share can't be opened any more (removed, deleted, or left): its boards go from here. */
  function gone(s: Share, why: 'removed' | 'deleted' | 'left') {
    // Not a newer copy of it (opened again from a link since): only this one.
    if (shares.get(s.id) !== s) return;
    const ws = store.workspace();
    const ids = idsOf(s);
    const name = (s.root && ws.boards[s.root]?.name.trim()) || 'A shared board';
    // Like deleting any board (main session check, 2026-10-06): every board as it is now is saved as
    // a version first, so Version history can bring these back. Not waited for (the boards are read
    // at once). After the owner's delete on this page (deleteBoardSafely saved one first), this one
    // matches the newest version, so it is removed again once saved (if this page is still open then).
    const versions = opts.versions?.();
    if (versions && ids.length) void saveSafetyVersion(store, versions, Date.now);
    close(s);
    comments.dropSeen(s.id);
    saveBase(opts.storage, s.id, null, null, 0);
    if (s.owner) {
      // The owner deleted it: like deleting any board, the boards inside it stay (theirs again).
      if (s.root && ws.boards[s.root]) {
        applying = true;
        try {
          store.shareDeleted(s.root);
        } finally {
          applying = false;
        }
      }
    } else {
      // Its boards come off the list of archived ones too (that list is this person's own).
      const off = offArchive(ws.boards, ids);
      const gone = off === ws.boards ? ids : [...ids, ARCHIVE_ID];
      applyBoards(Object.fromEntries(gone.map((id) => [id, ws.boards[id]])), off !== ws.boards && off[ARCHIVE_ID] ? { [ARCHIVE_ID]: off[ARCHIVE_ID] } : {});
    }
    // Off this person's list of shares too (it may already be).
    const selfLeave = leaving.has(s.id);
    if (why !== 'left') sendLeave(s.id, 'clean-up').catch(() => {});
    if (why === 'removed' && !selfLeave) opts.onNotice?.(`“${name}” is no longer shared with you.`);
    if (why === 'deleted' && !s.owner) opts.onNotice?.(`“${name}” was deleted by the person who shared it.`);
    publish();
    checkReady();
    report();
  }

  function close(s: Share) {
    // A join waiting on it fails (review 137-A M8).
    s.arrived.splice(0).forEach((fn) => fn());
    s.stops.splice(0).forEach((stop) => stop());
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
    shares.delete(s.id);
    remember();
  }

  function open(id: string, start?: { root: string; boards: Record<string, Board>; rev: number; owner: boolean; links: Links }, owner = false, ownerUid = '', role: Role | null = null) {
    const had = shares.get(id);
    // Opened by the list of shares before `share` got here (Firestore shows a write before it
    // resolves): what was shared is its agreed version, so text typed meanwhile is sent (review 137-A L1).
    if (had && start && !had.root && !had.base) {
      Object.assign(had, { root: start.root, owner: start.owner, ownerUid: backend.me.uid, links: start.links, people: [{ ...backend.me, role: 'edit' }], ready: true });
      agree(had, start.boards, start.rev);
      remember();
      publish();
      checkReady();
    }
    if (had || stopped) return had;
    const saved = start ?? readBase(opts.storage, id);
    const s: Share = {
      id,
      root: saved?.root ?? null,
      owner: start?.owner ?? owner,
      ownerUid: start ? backend.me.uid : ownerUid,
      links: start?.links ?? NO_LINKS,
      people: start ? [{ ...backend.me, role: 'edit' }] : [],
      role,
      heard: false,
      lowered: false,
      base: saved?.boards ?? null,
      baseRev: saved?.rev ?? 0,
      ready: Boolean(saved),
      waiting: null,
      unreadable: false,
      timer: null,
      upload: { kind: 'idle', failed: false },
      cameWith: boardCardKeys(saved?.boards ?? {}),
      seen: {},
      stops: [],
      arrived: [],
    };
    shares.set(id, s);
    remember();
    s.seen = boardsOf(s);
    // This device's save was written by an older copy of the app than the agreed version (a tab left open since
    // before an update): what it lacks isn't this person's deleting. The agreed boards are taken instead, and the
    // older save is kept in Version history.
    const opened = store.openedVersion();
    const agreedBy = start ? null : baseVersion(opts.storage, id);
    if (saved && agreedBy !== null && opened !== null && opened < agreedBy && s.root && !deepEqual(s.seen, saved.boards)) {
      const versions = opts.versions?.();
      if (versions) void saveSafetyVersion(store, versions, Date.now);
      applyBoards(s.seen, saved.boards);
      s.seen = boardsOf(s);
    }
    if (start) saveBase(opts.storage, s.id, s.root, s.base, s.baseRev);
    s.stops.push(
      backend.watchShare(
        id,
        (doc) => received(s, doc),
        (e) => {
          if ((e as { code?: string })?.code !== 'permission-denied') return;
          if (!s.owner) return gone(s, 'removed');
          // Its owner refused: deleted (a delete sent after its page was closed, say; job
          // share-delete-notes) once the server says it is gone, with no "no longer shared with you",
          // as for any delete of their own. Still there, or that can't be asked (offline): left as
          // it is, not to Trash and no clean-up leave (which would take the owner off a share still
          // open to everyone else); the page opened again listens again.
          // simple: a device that never had it (no remembered entry, so not known as theirs) still
          // shows the note; the server can't say whose a share it refuses was. Upgrade (keep the
          // owner in the list entry) if owners report it.
          backend.stillThere(id).then(
            (there) => !there && !stopped && gone(s, 'deleted'),
            () => {},
          );
        },
      ),
      backend.watchPeople(
        id,
        (people) => {
          s.people = people;
          s.heard = true;
          const was = roleOf(s);
          s.role = people.find((p) => p.uid === backend.me.uid)?.role ?? s.role;
          if (roleOf(s) !== was) remember();
          // Lowered to Can comment or Can view (job 161): changes not sent yet are put back now
          // (one on its way is dealt with when the server answers).
          const failed = s.upload.kind !== 'deleting' && s.upload.failed;
          if (readOnly(s) && (was === 'edit' || failed)) s.lowered = true;
          if (readOnly(s) && s.ready && s.upload.kind !== 'uploading' && (s.lowered || failed)) putBack(s);
          publish();
          s.arrived.splice(0).forEach((fn) => fn()); // a join waiting for the role
        },
        () => {
          s.heard = true;
          s.arrived.splice(0).forEach((fn) => fn());
        },
      ),
      comments.watch(id),
    );
    publish();
    return s;
  }

  // The shares this device had, straight away: their boards are known as shared before the server
  // answers (or if it can't), so the person's own boards never take them as theirs.
  const initial = readRemembered(opts.storage, backend.me.uid);
  said = initial.complete;
  for (const r of initial.items) open(r.id, undefined, r.owner, r.ownerUid, r.role);
  noting = true;
  groupCache = null;
  groups();
  publish();

  const stopList = backend.watchMyShares(
    (ids, confirmed) => {
      if (confirmed) for (const id of left) if (!ids.includes(id)) left.delete(id);
      for (const id of ids) if (!leaving.has(id) && !left.has(id)) open(id);
      if (confirmed) {
        // Left on another device (only by the server's own list: the offline copy may be out of date).
        // One whose leave is on its way here waits for that leave: if it fails, nothing changes.
        for (const s of [...shares.values()])
          if (!ids.includes(s.id) && s.ready && s.upload.kind !== 'deleting' && !leaving.has(s.id)) gone(s, 'left');
        said = true;
        // Kept even when empty, so the next page here knows at once (job #33).
        remember();
        publish();
      }
      listLoaded = true;
      checkReady();
    },
    () => {
      // Can't read the list (offline with nothing kept, or sharing not switched on online):
      // carry on without shared boards rather than keep the page waiting. Restoring isn't held
      // back for good either (job #33): no share can arrive through the list now.
      listLoaded = true;
      said = true;
      publish();
      checkReady();
    },
  );

  /** The boards when last looked at: screen-only updates (a pointer moving) are skipped quickly. */
  let lastWs: Workspace | null = null;
  const unsubscribe = store.subscribe(() => {
    if (applying || stopped) return;
    const ws = store.workspace();
    if (ws === lastWs && ![...shares.values()].some((s) => s.waiting)) return;
    lastWs = ws;
    for (const s of shares.values()) {
      if (s.waiting && !isGestureBusy(store)) {
        const doc = s.waiting;
        s.waiting = null;
        received(s, doc);
      }
      if (!s.ready) continue;
      // Its starting board gone from here (undoing its making, say): it comes back, since only the
      // person who shared it deletes it, for everyone, from the Boards menu.
      if (s.root && s.base?.[s.root] && !ws.boards[s.root]) {
        applyBoards({}, { [s.root]: s.base[s.root] });
        s.seen = {};
      }
      const now = boardsOf(s);
      const ids = Object.keys(now);
      const same = ids.length === Object.keys(s.seen).length && ids.every((id) => now[id] === s.seen[id]);
      if (same) continue;
      const moved = ids.length !== Object.keys(s.seen).length || ids.some((id) => !(id in s.seen));
      s.seen = now;
      schedule(s);
      // A board added to it, or deleted from it.
      if (moved) publish();
    }
  });

  const shareOf = (boardId: string) => [...shares.values()].find((s) => idsOf(s).includes(boardId))?.id ?? null;
  const need = (id: string) => {
    const s = shares.get(id);
    if (!s) throw new Error('Not a shared board');
    return s;
  };

  return {
    /** Whether board `id` is shared (it then syncs with its share, not with its owner's other boards). */
    isShared: (boardId: string) => shareOf(boardId) !== null,
    shareOf,
    /**
     * The person's own boards online (`ws`). As first read on this device (`first`, whole-app review H4): a
     * share's data holding a board with the id of one of them doesn't take it, even on a device that
     * didn't have it yet (anyone it is shared with can save anything in it). That board stays theirs.
     * Allowed: for whoever shared it, the board they shared and the boards inside it (that copy online
     * is from before sharing). Checked at every page load, so a board a share took before is given back.
     * A share whose starting board is one of them holds nothing here.
     * Every time, the rest of `ws` is noted as theirs (`own`, kept on the device), so a card for one of them copied on a shared board never takes it in,
     * also when that is the only board with a card for it (found in the review of the Trash fix, 2026-12-30).
     */
    ownCopy(ws: Workspace, first: boolean) {
      for (const s of first ? shares.values() : []) {
        if (!s.root || !s.base) continue;
        const allowed = s.owner ? boardsToShare(ws, s.root, new Set()) : [];
        const clash = clashingBoards(ws, s.base, allowed);
        if (!clash.length) continue;
        if (clash.includes(s.root)) [s.root, s.base] = [null, null];
        else s.base = Object.fromEntries(Object.entries(s.base).filter(([id]) => !clash.includes(id)));
        saveBase(opts.storage, s.id, s.root, s.base, s.baseRev);
      }
      const agreed = new Set([...shares.values()].flatMap((s) => Object.keys(s.base ?? {})));
      const more = Object.keys(ws.boards).filter((id) => !agreed.has(id) && !own.has(id));
      if (more.length) {
        more.forEach((id) => own.add(id));
        saveOwn(opts.storage, backend.me.uid, own);
        groupCache = null; // it was worked out without them
      }
      if (first || more.length) publish();
    },
    /** Shares board `boardId` (and the boards inside it); resolves with the share's id. */
    async share(boardId: string): Promise<string> {
      const existing = shareOf(boardId);
      if (existing) return existing;
      const ws = store.workspace();
      const taken = new Set([...shares.values()].flatMap(idsOf));
      const ids = boardsToShare(ws, boardId, taken);
      if (!ids.length) throw new Error('This board can’t be shared');
      const boards = Object.fromEntries(ids.map((id) => [id, ws.boards[id]]));
      const id = `s${randomKey(12)}`;
      const link = randomKey(20);
      await backend.createShare(id, boardId, link, serializeShare(boardId, boards), opts.client);
      open(id, { root: boardId, boards, rev: 1, owner: true, links: { ...NO_LINKS, edit: link } });
      // Changes made while it was being shared.
      if (!deepEqual(boardsOf(shares.get(id)!), boards)) schedule(shares.get(id)!);
      return id;
    },
    /** Joins a share from its link; resolves with its board's id once that has arrived. */
    async join(id: string, key: string): Promise<string> {
      // Opening a link to a board already here just opens it. The link is also tried online, not
      // waited for (offline, a save waits for the connection), when it may give a higher role (a
      // viewer given the edit link, job 161); one that doesn't work (turned off since) changes nothing.
      // simple: a leave of it still on its way here (clicked just before, or the clean-up after being
      // removed) can still take it away again
      // once it answers, as before. Not waited for, since a leave can wait offline for the connection;
      // upgrade if people report a board they reopened going again.
      const here = shares.get(id);
      // Use roleOf(here) (and retry while watchPeople hasn't answered for non-owners, in case a remembered
      // 'edit' role was lowered while away); server join checks the existing role and never lowers an editor.
      if (here && (roleOf(here) !== 'edit' || (!here.owner && !here.heard))) backend.join(id, key).catch(() => {});
      const added = !here && (await backend.join(id, key));
      // On it again (only once a join has worked, not while it is still here being left): a list
      // naming it opens it as usual.
      if (!here) left.delete(id);
      const s = open(id) ?? need(id);
      // (People arriving wake it too: it waits on until the board has, or the share has gone.)
      while (!s.ready && shares.has(id)) await new Promise<void>((done) => s.arrived.push(done));
      // Just joined: their role first (job 161), so a board they may only view never shows as editable.
      if (added && !roleOf(s) && !s.heard && s.root && shares.has(id)) await new Promise<void>((done) => s.arrived.push(done));
      if (!s.root || !shares.has(id)) {
        // Can't be used here (see refuse): off this person's list again, only if this join added them
        // (owner decision, 2026-10-18: someone already on it, on a new device whose shared-boards list
        // hasn't loaded, keeps it). Never their own share, and never one saved by a newer version of
        // the app, which an updated app opens (job #91).
        // Not after signing out, or once it went (that already took them off).
        if (added && !s.owner && !s.unreadable && shares.has(id)) {
          // Its boards go first, so a leave that fails gets the one retry (see sendLeave).
          gone(s, 'left');
          await sendLeave(id).catch(() => {});
        }
        throw new Error('This shared board can’t be opened');
      }
      return s.root;
    },
    /** The share link for `role` (null while turned off, or not given to this person). */
    link(id: string, page: string, role: Role = 'edit'): string | null {
      const key = shares.get(id)?.links[role];
      return key ? joinLink(page, id, key) : null;
    },
    /** Owner: turns `role`'s link on, with a new key (the first comment or view link changes the edit link too, D1). */
    makeLink: (id: string, role: Role) => backend.makeLink(id, role, newKeys()),
    /** Owner: turns all three links off (old copies stop working for good). */
    linksOff: (id: string) => backend.linksOff(id),
    /** Owner: changes someone's role (lowering them changes the links above their new role). */
    setRole: (id: string, uid: string, role: Role) => backend.setRole(id, uid, role, newKeys()),
    /** Owner: removes someone. Every link that is on changes too, so the copies they have stop working. */
    removePerson: (id: string, uid: string) => backend.removePerson(id, uid, newKeys()),
    /** Stop having a board someone shared: it goes from this person's boards. */
    async leave(id: string) {
      const s = need(id);
      if (s.owner) throw new Error('The person who shared a board can’t leave it');
      // Its boards go once the leave has answered (see sendLeave); a second click waits for the first.
      await sendLeave(id, 'own', s);
      // (Already gone then, unless this copy's Leave joined a leave sent for an earlier copy: a safety net.)
      gone(s, 'left');
    },
    /** Owner: deletes the shared board for everyone (the boards inside it stay with the owner). */
    async deleteShare(id: string) {
      const s = need(id);
      s.upload = {
        kind: 'deleting',
        inFlight: s.upload.kind === 'uploading' || (s.upload.kind === 'deleting' && s.upload.inFlight),
        // A change still waiting for its timer is owed too.
        again: (s.upload.kind !== 'idle' && s.upload.again) || !!s.timer,
        failed: s.upload.failed,
      };
      if (s.timer) clearTimeout(s.timer);
      s.timer = null;
      try {
        await backend.deleteShare(id, s.ownerUid);
      } catch (e) {
        if (s.upload.kind === 'deleting') {
          const owed = s.upload.again;
          s.upload = s.upload.inFlight
            ? { kind: 'uploading', again: owed, failed: s.upload.failed }
            : { kind: 'idle', failed: s.upload.failed };
          // Not sent while the delete was on its way: sent now, so it never shows as Saved unsent.
          // (One still on its way sends it when it lands, as `again`.)
          if (owed && s.upload.kind === 'idle' && shares.has(s.id)) schedule(s);
        }
        report();
        throw e;
      }
      gone(s, 'deleted');
    },
    thread: comments.thread,
    addComment: comments.addComment,
    resolve: comments.resolve,
    deleteComment: comments.deleteComment,
    markSeen: comments.markSeen,
    /** The connection is back: send what is waiting now. */
    retry() {
      for (const s of shares.values()) upload(s);
    },
    /** Send waiting changes now (the page is being hidden). */
    flush() {
      for (const s of shares.values()) if (s.timer) upload(s);
    },
    stop() {
      stopped = true;
      stopList();
      unsubscribe();
      for (const s of [...shares.values()]) close(s);
    },
  };
}

/** A new key for each link, for whichever a change needs. */
const newKeys = (): NewKeys => ({ edit: randomKey(20), comment: randomKey(20), view: randomKey(20) });

export type Sharing = ReturnType<typeof startSharing>;
