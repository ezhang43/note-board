import { deepEqual } from '../model/merge';
import {
  canPublishBoard,
  isPublicId,
  publicPageLink,
  serializePublicPage,
  type PublicSubBoard,
} from '../model/publicPage';
import { randomKey } from '../model/sharing';
import type { Workspace } from '../model/workspace';
import type { PublicPageBackend } from './publicServer';
import type { Store } from './store';
import { SYNC_DELAY } from './sync';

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

/**
 * Manages the signed-in owner's published boards:
 * - Mirrors `boards/{uid}/published` into `store.setPublished`.
 * - Watches board edits and pushes sanitized updates live after `SYNC_DELAY`.
 * - Keeps parent boards' `subBoards` links in sync when sub-boards are published, renamed, or unpublished.
 */
export function startPublishing(store: Store, backend: PublicPageBackend) {
  const published = new Map<string, string>(); // boardId → pid
  const lastSent = new Map<string, string>(); // pid → last serialized payload
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let stopped = false;

  function syncUi() {
    const next = Object.fromEntries([...published.entries()].sort(([a], [b]) => a.localeCompare(b)));
    if (!deepEqual(next, store.getState().ui.published)) store.setPublished(next);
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

  function buildPayload(ws: Workspace, boardId: string): string | null {
    const board = ws.boards[boardId];
    if (!board) return null;
    return serializePublicPage(board, publishedSubMap(ws));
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
    const data = buildPayload(store.workspace(), boardId);
    if (!data || lastSent.get(pid) === data) return;
    lastSent.set(pid, data);
    backend.updatePublished(pid, data).catch(() => {
      // Failed (offline or refused): clear lastSent so the next edit retries.
      if (lastSent.get(pid) === data) lastSent.delete(pid);
    });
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

  const stopWatch = backend.watchMyPublished(
    (entries) => {
      if (stopped) return;
      const nextIds = new Set(entries.map((e) => e.boardId));
      for (const bid of [...published.keys()]) {
        if (!nextIds.has(bid)) {
          const oldPid = published.get(bid)!;
          published.delete(bid);
          lastSent.delete(oldPid);
          clearTimer(bid);
        }
      }
      for (const { boardId, pid } of entries) {
        if (!isPublicId(pid)) continue;
        published.set(boardId, pid);
      }
      syncUi();
    },
    () => {
      // Couldn't read published list (offline or rules not deployed yet): keep working quietly.
    },
  );

  let lastWs: Workspace | null = null;
  const unsubscribe = store.subscribe(() => {
    if (stopped || !published.size) return;
    const ws = store.workspace();
    if (ws === lastWs) return;
    const prev = lastWs;
    lastWs = ws;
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
    link(boardId: string, pageBase: string): string | null {
      const pid = published.get(boardId);
      return pid ? publicPageLink(pageBase, pid) : null;
    },
    async publish(boardId: string): Promise<string> {
      const existing = published.get(boardId);
      if (existing) return existing;
      if (!canPublishBoard(store.getState().ui.shares, boardId)) {
        throw new Error('Only the board’s owner can publish it.');
      }
      const ws = store.workspace();
      if (!ws.boards[boardId]) throw new Error('Board not found');
      const pid = randomKey(24);
      const data = buildPayload(ws, boardId)!;
      await backend.publish(boardId, pid, data);
      if (stopped) return pid;
      published.set(boardId, pid);
      lastSent.set(pid, data);
      lastWs = store.workspace();
      syncUi();
      refreshParentsOf(boardId);
      return pid;
    },
    async unpublish(boardId: string): Promise<void> {
      const pid = published.get(boardId);
      if (!pid) return;
      if (!canPublishBoard(store.getState().ui.shares, boardId)) {
        throw new Error('Only the board’s owner can unpublish it.');
      }
      clearTimer(boardId);
      await backend.unpublish(boardId, pid);
      if (stopped) return;
      published.delete(boardId);
      lastSent.delete(pid);
      syncUi();
      refreshParentsOf(boardId);
    },
    flush() {
      for (const boardId of [...timers.keys()]) pushNow(boardId);
    },
    stop() {
      stopped = true;
      stopWatch();
      unsubscribe();
      for (const boardId of [...timers.keys()]) clearTimer(boardId);
      published.clear();
      lastSent.clear();
      syncUi();
    },
  };
}

export type Publishing = ReturnType<typeof startPublishing>;
