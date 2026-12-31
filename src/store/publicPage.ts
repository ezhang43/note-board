import { deepEqual } from '../model/merge';
import {
  canPublishBoard,
  isPublicId,
  publicPageLink,
  readPublicPage,
  serializePublicPage,
  type PublicSubBoard,
} from '../model/publicPage';
import { randomKey } from '../model/sharing';
import type { Workspace } from '../model/workspace';
import type { PublicPageBackend } from './publicServer';
import type { Store } from './store';
import { SYNC_DELAY } from './syncLimits';

export {
  memoryPublicServer,
  publicServerBackend,
  type PublicPageBackend,
  type PublicPageDoc,
  type PublicPageReader,
  type PublicPageServer,
  type PublishedEntry,
} from './publicServer';

// Publishing a board as a public read-only page (job 378, H10).
// Each published board has its own Firestore document `published/{pid}` holding a sanitized single-board
// snapshot, plus owner-only metadata (`published/{pid}/private/meta`) and index (`boards/{uid}/published/{boardId}`).
//
// simple: live updates to a published board are pushed only from the owner's devices (Firestore rules allow
// only the owner to update `published/{pid}`). On a board that is both shared and published, another editor's
// change appears on the public page only while the owner has the app open (and receives that edit). Upgrade
// with a server-side trigger if live collaborator-to-public propagation while the owner is away is needed.

/**
 * How long a published board must stay missing here before its page is taken down. A page taken down can never
 * come back, and a board can be missing for a moment without being deleted: just made on another device, or on its
 * way into a share. (Deleting a board from the Boards menu takes its page down at once: deleteBoardSafely.)
 */
export const GONE_WAIT = 5 * 60_000;
/** The same for a board that is in Trash, so known to be deleted. Not at once: one just restored and published again on another device may still be in Trash here. */
export const TRASH_WAIT = 30_000;

export interface PublishingOptions {
  /** Take no page down until `boardsReady()` is called: the boards here may be none yet (a fresh sign-in) or this device's older offline copy. */
  waitForBoards?: boolean;
}

/**
 * Manages the signed-in owner's published boards:
 * - Mirrors `boards/{uid}/published` into `store.setPublished` (with `publishedKnown` once loaded).
 * - Watches board edits and pushes sanitized updates live after `SYNC_DELAY`.
 * - Sweeps and unpublishes any published board that has been missing from `ws.boards` for `GONE_WAIT`
 *   (`TRASH_WAIT` once in Trash; deleted to Trash, removed via `shareDeleted`, or deleted before the published list arrived), once shares, the
 *   online own boards, and the published list are all known.
 * - Keeps parent boards' `subBoards` links in sync when sub-boards are published, renamed, or unpublished.
 */
export function startPublishing(store: Store, backend: PublicPageBackend, opts: PublishingOptions = {}) {
  const published = new Map<string, string>(); // boardId → pid
  const allowCopyMap = new Map<string, boolean>(); // boardId → opt-in copy allowed
  const allowCopyHydrated = new Set<string>(); // pids whose allowCopy setting has been hydrated from server or explicitly set
  const hydrating = new Set<string>(); // in-flight readPublished guard per pid
  const lastSent = new Map<string, string>(); // pid → last serialized content payload
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const unpublishing = new Set<string>(); // boardIds whose unpublish is currently in flight
  const gone = new Map<string, { pid: string; timer: ReturnType<typeof setTimeout>; wait: number }>(); // boardId → until its page is taken down
  let known = false;
  let boardsLoaded = !opts.waitForBoards;
  let stopped = false;

  function syncUi() {
    const next = Object.fromEntries([...published.entries()].sort(([a], [b]) => a.localeCompare(b)));
    // Only hydrated boards get a boolean entry (`true` or `false`); unhydrated boards stay omitted (`undefined`) so the UI disables the checkbox until known.
    const allowNext = Object.fromEntries(
      [...published.entries()]
        .filter(([, pid]) => allowCopyHydrated.has(pid))
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([bid]) => [bid, allowCopyMap.get(bid) === true] as const),
    );
    const ui = store.getState().ui;
    if (!deepEqual(next, ui.published) || known !== ui.publishedKnown || !deepEqual(allowNext, ui.publishedAllowCopy)) {
      store.setPublished(next, known, allowNext);
    }
  }

  /** Hydrates `allowCopy` from the server's `published/{pid}` doc (with in-flight deduping). */
  function hydrateAllowCopy(boardId: string, pid: string, force = false) {
    if ((!force && allowCopyHydrated.has(pid)) || hydrating.has(pid)) return;
    if (!backend.readPublished) {
      allowCopyHydrated.add(pid);
      syncUi();
      return;
    }
    hydrating.add(pid);
    void backend
      .readPublished(pid)
      .then((doc) => {
        if (stopped || published.get(boardId) !== pid) return;
        const payload = readPublicPage(doc?.data ?? null);
        allowCopyMap.set(boardId, payload?.allowCopy === true);
        allowCopyHydrated.add(pid);
        syncUi();
      })
      .catch(() => {
        // Offline or transient failure: retry on next online / SharePanel open / retry().
      })
      .finally(() => {
        hydrating.delete(pid);
      });
  }

  /** Map of boardId → { pid, name } for every currently-published board of this owner. */
  function publishedSubMap(ws: Workspace): Record<string, PublicSubBoard> {
    const out: Record<string, PublicSubBoard> = {};
    for (const [bid, pid] of published) {
      const b = ws.boards[bid];
      if (b) out[bid] = { pid, name: b.name };
    }
    return out;
  }

  function buildPayload(ws: Workspace, boardId: string, allow = false): string | null {
    const board = ws.boards[boardId];
    if (!board) return null;
    return serializePublicPage(board, publishedSubMap(ws), allow);
  }

  function clearTimer(boardId: string) {
    const t = timers.get(boardId);
    if (t) {
      clearTimeout(t);
      timers.delete(boardId);
    }
  }

  function pushNow(boardId: string) {
    clearTimer(boardId);
    if (stopped) return;
    const pid = published.get(boardId);
    if (!pid) return;
    // Content updates do not wait on hydration: backend.updatePublished preserves the server's allowCopy flag atomically.
    const data = buildPayload(store.workspace(), boardId);
    if (!data || lastSent.get(pid) === data) return;
    lastSent.set(pid, data);
    backend.updatePublished(pid, data).then(
      (serverAllow) => {
        if (stopped || published.get(boardId) !== pid || typeof serverAllow !== 'boolean') return;
        allowCopyMap.set(boardId, serverAllow);
        allowCopyHydrated.add(pid);
        syncUi();
      },
      () => {
        // Failed (offline or refused): clear lastSent so the next edit retries.
        if (lastSent.get(pid) === data) lastSent.delete(pid);
      },
    );
  }

  function schedule(boardId: string) {
    if (stopped || !published.has(boardId)) return;
    clearTimer(boardId);
    timers.set(
      boardId,
      setTimeout(() => pushNow(boardId), SYNC_DELAY),
    );
  }

  /** Updates any published parent board that has a board card pointing to `childId`. */
  function refreshParentsOf(childId: string) {
    const ws = store.workspace();
    for (const boardId of published.keys()) {
      if (boardId === childId) continue;
      const b = ws.boards[boardId];
      if (!b) continue;
      if (Object.values(b.cards).some((c) => c.kind === 'board' && c.boardId === childId)) {
        pushNow(boardId);
      }
    }
  }

  async function runUnpublish(boardId: string, pid: string): Promise<void> {
    if (unpublishing.has(boardId)) return;
    unpublishing.add(boardId);
    clearTimer(boardId);
    try {
      await backend.unpublish(boardId, pid);
      if (stopped) return;
      if (published.get(boardId) === pid) {
        published.delete(boardId);
        allowCopyMap.delete(boardId);
        allowCopyHydrated.delete(pid);
        lastSent.delete(pid);
        syncUi();
      }
      refreshParentsOf(boardId);
    } finally {
      unpublishing.delete(boardId);
    }
  }

  /** Whether `boardId`, published as `pid`, is not among the boards here, with everything loaded that could still bring it. */
  const isGone = (boardId: string, pid: string) =>
    !stopped && known && boardsLoaded && store.getState().ui.sharesKnown && published.get(boardId) === pid && !store.workspace().boards[boardId];

  /**
   * Takes down the page of a board gone from here, once the server says it is gone there too. A computer that
   * slept, or a newer copy of the boards still held back, may only make it look gone; and an unpublish sent
   * offline would wait and go through later, whatever had happened to the board by then.
   */
  async function takeDown(boardId: string, pid: string) {
    if (!isGone(boardId, pid) || (await backend.stillOnline?.(boardId))) return;
    if (isGone(boardId, pid)) await runUnpublish(boardId, pid);
  }

  /**
   * Unpublishes any board in `published` that is no longer in `ws.boards` (deleted to Trash,
   * deleted remotely via `shareDeleted`, or deleted before the published list loaded) once it has
   * been gone for `GONE_WAIT` (`TRASH_WAIT` when it is in Trash); one that turns up meanwhile is left alone.
   */
  function sweepDeleted() {
    const waitFor = (boardId: string) => (store.workspace().trash?.[boardId] ? TRASH_WAIT : GONE_WAIT);
    for (const [boardId, { pid, timer, wait }] of gone) {
      if (isGone(boardId, pid) && wait === waitFor(boardId)) continue;
      clearTimeout(timer);
      gone.delete(boardId);
    }
    for (const [boardId, pid] of published) {
      if (gone.has(boardId) || unpublishing.has(boardId) || !isGone(boardId, pid)) continue;
      const wait = waitFor(boardId);
      const timer = setTimeout(() => {
        gone.delete(boardId);
        void takeDown(boardId, pid).catch(() => {
          // Offline or transient failure: remains in `published` and is tried again on `retry()` or the next change.
        });
      }, wait);
      gone.set(boardId, { pid, timer, wait });
    }
  }

  // Mark publishedKnown=false immediately while waiting for the first snapshot.
  syncUi();

  const stopWatch = backend.watchMyPublished(
    (entries) => {
      if (stopped) return;
      const changed: string[] = [];
      const nextIds = new Set(entries.map((e) => e.boardId));
      for (const bid of [...published.keys()]) {
        if (!nextIds.has(bid)) {
          const oldPid = published.get(bid)!;
          published.delete(bid);
          allowCopyMap.delete(bid);
          allowCopyHydrated.delete(oldPid);
          lastSent.delete(oldPid);
          clearTimer(bid);
          changed.push(bid);
        }
      }
      for (const { boardId, pid } of entries) {
        if (!isPublicId(pid)) continue;
        if (published.get(boardId) !== pid) changed.push(boardId);
        published.set(boardId, pid);
        hydrateAllowCopy(boardId, pid);
      }
      known = true;
      syncUi();
      sweepDeleted();
      for (const bid of changed) refreshParentsOf(bid);
    },
    () => {
      // Couldn't read published list (offline or rules not deployed yet): mark known so UI doesn't stay stuck.
      known = true;
      syncUi();
    },
  );

  let lastWs: Workspace | null = null;
  let lastSharesKnown = store.getState().ui.sharesKnown;
  const unsubscribe = store.subscribe(() => {
    if (stopped) return;
    const sharesKnown = store.getState().ui.sharesKnown;
    if (sharesKnown && !lastSharesKnown) {
      lastSharesKnown = true;
      sweepDeleted();
    } else {
      lastSharesKnown = sharesKnown;
    }
    if (!published.size) return;
    const ws = store.workspace();
    if (ws === lastWs) return;
    const prev = lastWs;
    lastWs = ws;
    sweepDeleted();
    for (const [boardId, pid] of published) {
      const board = ws.boards[boardId];
      if (!board) continue;
      const data = buildPayload(ws, boardId);
      if (data && data !== lastSent.get(pid)) {
        schedule(boardId);
      }
      // If a published board was renamed, any published parent referencing it will see a changed payload above too.
      if (prev?.boards[boardId] && prev.boards[boardId].name !== board.name) {
        refreshParentsOf(boardId);
      }
    }
  });

  return {
    pidOf: (boardId: string): string | null => published.get(boardId) ?? null,
    allowCopyOf: (boardId: string): boolean => allowCopyMap.get(boardId) === true,
    /** Refreshes `allowCopy` from the server (called when SharePanel opens so cross-device toggles appear fresh). */
    refreshAllowCopy(boardId: string) {
      const pid = published.get(boardId);
      if (pid) hydrateAllowCopy(boardId, pid, true);
    },
    link(boardId: string, pageBase: string): string | null {
      const pid = published.get(boardId);
      return pid ? publicPageLink(pageBase, pid) : null;
    },
    /** Signals that the owner's boards here are the online ones (not only this device's offline copy), enabling deleted-board sweeps. */
    boardsReady() {
      boardsLoaded = true;
      sweepDeleted();
    },
    /** Retries any pending deleted-board unpublishes or unsent updates once back online. */
    retry() {
      sweepDeleted();
      for (const [boardId, pid] of published) {
        if (!allowCopyHydrated.has(pid)) hydrateAllowCopy(boardId, pid);
        pushNow(boardId);
      }
    },
    async publish(boardId: string): Promise<string> {
      if (!known) throw new Error('Published pages are still loading. Try again in a moment.');
      const existing = published.get(boardId);
      if (existing) return existing;
      if (!canPublishBoard(store.getState().ui.shares, boardId)) {
        throw new Error('Only the board’s owner can publish it.');
      }
      const ws = store.workspace();
      if (!ws.boards[boardId]) throw new Error('Board not found');
      const pid = randomKey(24);
      const data = buildPayload(ws, boardId, false)!;
      // Transaction on the backend: returns the existing server pid if another device already published boardId.
      const actualPid = await backend.publish(boardId, pid, data);
      if (stopped) return actualPid;
      published.set(boardId, actualPid);
      if (actualPid === pid) {
        allowCopyMap.set(boardId, false);
        allowCopyHydrated.add(actualPid);
        lastSent.set(actualPid, data);
      } else {
        hydrateAllowCopy(boardId, actualPid);
      }
      lastWs = store.workspace();
      syncUi();
      refreshParentsOf(boardId);
      return actualPid;
    },
    async setAllowCopy(boardId: string, allow: boolean): Promise<void> {
      const pid = published.get(boardId);
      if (!pid) return;
      if (!canPublishBoard(store.getState().ui.shares, boardId)) {
        throw new Error('Only the board’s owner can change copying.');
      }
      const prev = allowCopyMap.get(boardId);
      const wasHydrated = allowCopyHydrated.has(pid);
      allowCopyMap.set(boardId, allow);
      syncUi();
      try {
        if (backend.setPublishedAllowCopy) {
          // Flip only allowCopy atomically on the server; leave any pending board-edit debounce timer intact.
          await backend.setPublishedAllowCopy(pid, allow);
        } else {
          const data = buildPayload(store.workspace(), boardId, allow);
          if (!data) return;
          await backend.updatePublished(pid, data);
        }
        if (!stopped && published.get(boardId) === pid) {
          allowCopyHydrated.add(pid);
          syncUi();
        }
      } catch (e) {
        if (!stopped && published.get(boardId) === pid) {
          if (prev === undefined) allowCopyMap.delete(boardId);
          else allowCopyMap.set(boardId, prev);
          if (!wasHydrated) allowCopyHydrated.delete(pid);
          syncUi();
        }
        throw e;
      }
    },
    async unpublish(boardId: string): Promise<void> {
      const pid = published.get(boardId);
      if (!pid) return;
      if (!canPublishBoard(store.getState().ui.shares, boardId)) {
        throw new Error('Only the board’s owner can unpublish it.');
      }
      await runUnpublish(boardId, pid);
    },
    flush() {
      for (const boardId of [...timers.keys()]) pushNow(boardId);
    },
    stop() {
      stopped = true;
      stopWatch();
      unsubscribe();
      for (const boardId of [...timers.keys()]) clearTimer(boardId);
      for (const { timer } of gone.values()) clearTimeout(timer);
      gone.clear();
      published.clear();
      allowCopyMap.clear();
      allowCopyHydrated.clear();
      hydrating.clear();
      lastSent.clear();
      known = false;
      syncUi();
    },
  };
}

export type Publishing = ReturnType<typeof startPublishing>;
