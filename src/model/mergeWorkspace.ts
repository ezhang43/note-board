import { deepEqual, mergeBoardSets } from './merge';
import { restoreFromTrash, type TrashMap } from './trash';
import type { Workspace } from './workspace';

// Combining a person's own boards changed on two devices (launch review, owner yes 2026-12-23):
// `base` is what both started from, `mine` this device's boards, `theirs` the ones online. Boards
// combine as shared ones do (merge.ts); this adds Trash and the home board.

/** No boards at all: what both sides started from when nothing was ever agreed. */
export const NOTHING: Workspace = { home: '', boards: {} };

/** Trash entry by entry: added or changed on either side is kept (mine when both changed it); one side taking an entry out counts unless the other changed it. */
function mergeTrash(base: TrashMap, mine: TrashMap, theirs: TrashMap): TrashMap {
  const out: TrashMap = {};
  for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
    const [b, m, t] = [base[id], mine[id], theirs[id]];
    const entry = deepEqual(m, b) ? t : deepEqual(t, b) ? m : (m ?? t);
    if (entry) out[id] = entry;
  }
  return out;
}

export function mergeWorkspaces(base: Workspace, mine: Workspace, theirs: Workspace): Workspace {
  if (deepEqual(mine, base)) return theirs;
  if (deepEqual(theirs, base)) return mine;
  const boards = mergeBoardSets(base.boards, mine.boards, theirs.boards);
  const trash = mergeTrash(base.trash ?? {}, mine.trash ?? {}, theirs.trash ?? {});
  const wanted = mine.home !== base.home ? [mine.home, theirs.home] : [theirs.home, mine.home];
  let home = wanted.find((id) => boards[id]);
  if (home === undefined) {
    // Each side deleted the other's home board: a home board is never lost.
    home = mine.home;
    boards[home] = mine.boards[home];
  }
  delete trash[home];
  let out: Workspace = { home, boards };
  if (Object.keys(trash).length) out.trash = trash;
  // Deleted on one side, edited on the other: the edited board stays, out of Trash, with the board
  // cards that opened it put back where they were.
  for (const id of Object.keys(trash)) {
    const board = boards[id];
    if (!board || base.trash?.[id]) continue;
    const { [id]: _live, ...others } = out.boards;
    out = restoreFromTrash({ ...out, boards: others, trash: { ...out.trash, [id]: { ...trash[id], board } } }, id);
  }
  return out;
}

/**
 * Only what differs between two versions, as two small workspaces (each with its home board, so it
 * reads back like any other): mergeWorkspaces with these gives the same as with the whole ones.
 */
export function changesOnly(base: Workspace, mine: Workspace): { base: Workspace; mine: Workspace } {
  const differ = <T>(a: Record<string, T> = {}, b: Record<string, T> = {}) => new Set([...Object.keys(a), ...Object.keys(b)].filter((id) => !deepEqual(a[id], b[id])));
  const keep = <T>(from: Record<string, T> = {}, ids: Set<string>) => Object.fromEntries(Object.entries(from).filter(([id]) => ids.has(id)));
  const boards = differ(base.boards, mine.boards).add(base.home).add(mine.home);
  const trash = differ(base.trash, mine.trash);
  const part = (ws: Workspace): Workspace => {
    const kept = keep(ws.trash, trash);
    return { home: ws.home, boards: keep(ws.boards, boards), ...(Object.keys(kept).length ? { trash: kept } : {}) };
  };
  return { base: part(base), mine: part(mine) };
}
