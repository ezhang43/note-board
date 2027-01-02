import { createBoard, deleteBlocks } from './board';
import { BOARD_VERSION, isId, readBoard, readBoardData } from './persist';
import { captureBoardCards, parseTrash, pruneTrash, type TrashedBoard } from './trash';
import type { Board } from './types';

// Several boards, and boards inside boards (owner request, 2026-10-05). Every board is kept and
// saved together, as one "workspace"; one of them is the home board, which is never deleted. A
// board is "inside" another when that one has a board card opening it.

export interface Workspace {
  /** The board everything starts from: never deleted. */
  home: string;
  boards: Record<string, Board>;
  /** Deleted boards waiting 30 days in Trash, keyed by board id. Left out when empty. */
  trash?: Record<string, TrashedBoard>;
}

/** Which board is open, remembered on each device (not synced: each device can show its own). */
export const OPEN_BOARD_KEY = 'note-board:open';
/** The id the home board gets when an older single board is read. */
export const HOME_ID = 'home';
/**
 * The board that lists the archived boards (owner request, 2027-01-02; see archive.ts): one note per
 * archived board, whose id says which. It is an ordinary board, so the saved format stays as it is and
 * syncs, merges and backs up as it did; always this id, so two devices that each make it end up with one.
 * It opens no board and is never shown or opened itself.
 */
export const ARCHIVE_ID = 'archived-boards';
/** The id of the note that says board `id` is archived. */
export const archiveNote = (id: string) => `archived_${id}`;
/**
 * Saved shape of a workspace: { version, home, boards } (each board as in version 2). Raised by one
 * whenever the saved shape changes, even by one field (review 137-A M1): an older copy of the app
 * still open then refuses the boards instead of dropping what it doesn't know and saving that loss.
 * A test (persist-roundtrip) fails until it is raised. Every version from OLDEST_WORKSPACE_VERSION up to it is read.
 */
export const WORKSPACE_VERSION = 9;
export const OLDEST_WORKSPACE_VERSION = 3;
/**
 * The version a shared board's data is saved as (serializeShare). Raised with WORKSPACE_VERSION to 9
 * because v9 adds underline to a box's format.
 */
export const SHARE_VERSION = 9;

export function serializeWorkspace(ws: Workspace, now = Date.now()): string {
  const trash = pruneTrash(ws.trash, now);
  return JSON.stringify({ version: WORKSPACE_VERSION, home: ws.home, boards: ws.boards, ...(trash ? { trash } : {}) });
}

/** The version number saved text carries; null for text without one. */
export function versionOf(raw: string): number | null {
  try {
    const v = (JSON.parse(raw) as { version?: unknown } | null)?.version;
    return typeof v === 'number' ? v : null;
  } catch {
    return null;
  }
}

/** Saved text (as serializeWorkspace wrote it) as `version` would have saved the same boards: only the number differs. */
export function asVersion(data: string, version: number): string {
  return JSON.stringify({ ...JSON.parse(data), version });
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Reads saved data: a workspace, or a single board saved before there were several (then it is
 * the home board, and `legacy` is true). Null when it can't be read at all (damaged, or saved by
 * a newer version of the app).
 */
export function readWorkspace(raw: string | null, now = Date.now()): { ws: Workspace; legacy: boolean } | null {
  const single = readBoard(raw);
  if (single) return { ws: { home: HOME_ID, boards: { [HOME_ID]: single } }, legacy: true };
  let data: unknown;
  try {
    data = raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || typeof data.version !== 'number' || data.version < OLDEST_WORKSPACE_VERSION || data.version > WORKSPACE_VERSION || !isObject(data.boards)) return null;
  const boards: Record<string, Board> = {};
  for (const [id, b] of Object.entries(data.boards)) {
    const board = isId(id) ? readBoardData(BOARD_VERSION, b) : null;
    if (board) boards[id] = board;
  }
  const ids = Object.keys(boards);
  if (!ids.length) return null;
  const home = isId(data.home) && boards[data.home] ? data.home : (ids.find((id) => id !== ARCHIVE_ID) ?? ids[0]);
  const trash = parseTrash(data.trash, home, now);
  return { ws: trash ? { home, boards, trash } : { home, boards }, legacy: false };
}

/** Reads saved data; anything unreadable gives a fresh workspace with one empty board. */
export function parseWorkspace(raw: string | null): Workspace {
  return readWorkspace(raw)?.ws ?? { home: HOME_ID, boards: { [HOME_ID]: createBoard() } };
}

/** The boards that `board`'s board cards open, in board order (a column's cards in its place). Never the list of archived boards, whatever a card says: so nothing that follows cards (sharing, duplicating) takes it along. */
export function boardLinks(board: Board): string[] {
  const out: string[] = [];
  const visit = (id: string) => {
    const card = board.cards[id];
    if (card?.kind === 'board' && card.boardId !== ARCHIVE_ID && !out.includes(card.boardId)) out.push(card.boardId);
  };
  for (const id of board.order) {
    const col = board.columns[id];
    if (col) col.cardIds.forEach(visit);
    else visit(id);
  }
  return out;
}

/** Boards that some board card opens. */
function linkedBoards(ws: Workspace): Set<string> {
  const linked = new Set<string>();
  for (const [id, board] of Object.entries(ws.boards)) for (const to of boardLinks(board)) if (to !== id && ws.boards[to]) linked.add(to);
  return linked;
}

/**
 * The board list, in the order the Boards menu shows it: the home board and the boards inside it
 * (each indented under the board that opens it), then each board that no card opens, with its own.
 * Every board is listed once, even when boards open each other, but not the list of archived boards.
 */
export function boardTree(ws: Workspace): { id: string; depth: number }[] {
  const rows: { id: string; depth: number }[] = [];
  const seen = new Set<string>(ws.home === ARCHIVE_ID ? [] : [ARCHIVE_ID]);
  const walk = (id: string, depth: number) => {
    if (seen.has(id) || !ws.boards[id]) return;
    seen.add(id);
    rows.push({ id, depth });
    for (const to of boardLinks(ws.boards[id])) walk(to, depth + 1);
  };
  walk(ws.home, 0);
  const linked = linkedBoards(ws);
  for (const id of Object.keys(ws.boards)) if (!linked.has(id)) walk(id, 0);
  // Boards only opened from each other (a loop away from every top board).
  for (const id of Object.keys(ws.boards)) walk(id, 0);
  return rows;
}

/**
 * The board Ctrl+arrow keys go to from board `id` (owner request, 2026-10-16), or null when there is
 * none: next / previous in the Boards menu order (sub-boards included, no wrap), up to the board
 * above, down into the first board inside it.
 */
export function boardNeighbor(ws: Workspace, id: string, move: 'next' | 'previous' | 'up' | 'down'): string | null {
  const rows = boardTree(ws);
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0) return null;
  if (move === 'next') return rows[at + 1]?.id ?? null;
  if (move === 'previous') return rows[at - 1]?.id ?? null;
  if (move === 'down') return rows[at + 1]?.depth === rows[at].depth + 1 ? rows[at + 1].id : null;
  const path = pathTo(ws, id);
  return path.length > 1 ? path[path.length - 2] : null;
}

/** The boards from the top down to `id` (as listed by boardTree), for going back up. */
export function pathTo(ws: Workspace, id: string): string[] {
  const rows = boardTree(ws);
  const at = rows.findIndex((r) => r.id === id);
  if (at < 0) return [id];
  const path = [id];
  let depth = rows[at].depth;
  for (let i = at - 1; i >= 0 && depth > 0; i--) {
    if (rows[i].depth === depth - 1) {
      path.unshift(rows[i].id);
      depth--;
    }
  }
  return path;
}

/**
 * Deletes board `id` and every card that opens it, on every board, placing the board into Trash with
 * the deletion time and its board cards' places. Boards inside it are kept (they then stand alone).
 * It leaves the list of archived boards too, so Restore puts it back in the Boards menu.
 * The home board is never deleted.
 */
export function withoutBoard(ws: Workspace, id: string, now = Date.now()): Workspace {
  if (id === ws.home || !ws.boards[id]) return ws;
  const cards = captureBoardCards(ws, id);
  const boards: Record<string, Board> = {};
  for (const [bid, board] of Object.entries(ws.boards)) {
    if (bid === id) continue;
    const gone = Object.values(board.cards).filter((c) => c.kind === 'board' && c.boardId === id).map((c) => c.id);
    boards[bid] = gone.length ? deleteBlocks(board, gone) : board;
  }
  const trash: Record<string, TrashedBoard> = { ...ws.trash, [id]: { board: ws.boards[id], deletedAt: now, cards } };
  return { home: ws.home, boards: offArchive(boards, [id]), trash };
}

/** `boards` with the boards `ids` off the list of archived ones; the list goes with its last note. The same object when none was on it. */
export function offArchive(boards: Record<string, Board>, ids: string[]): Record<string, Board> {
  const { [ARCHIVE_ID]: list, ...others } = boards;
  const notes = ids.map(archiveNote).filter((note) => list?.cards[note]);
  if (!notes.length) return boards;
  const left = deleteBlocks(list, notes);
  return left.order.length ? { ...others, [ARCHIVE_ID]: left } : others;
}

/** An empty, unnamed board that isn't home or archived and that no card opens: a new board left unused. */
export function isLeftoverBoard(ws: Workspace, id: string): boolean {
  const b = ws.boards[id];
  if (!b || id === ws.home || b.name.trim() || b.order.length || Object.keys(b.cards).length) return false;
  if (linkedBoards(ws).has(id) || ws.boards[ARCHIVE_ID]?.cards[archiveNote(id)]) return false;
  // A card for it on a board waiting in Trash (job 376) still opens it: restoring that board needs it.
  return !Object.values(ws.trash ?? {}).some((t) => Object.values(t.board.cards).some((c) => c.kind === 'board' && c.boardId === id));
}
