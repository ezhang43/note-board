import { addCard, createBoard, shownName } from './board';
import { createCard } from './cards';
import type { NoteCard } from './types';
import { ARCHIVE_ID, archiveNote, boardLinks, boardTree, offArchive, type Workspace } from './workspace';

// Archiving finished boards (owner request, 2027-01-02): an archived board leaves the Boards menu, with
// the boards inside it, until it is brought back. Nothing on it or on any other board changes: only the
// list of archived boards does (ARCHIVE_ID), so if that list is ever lost the boards are simply back in the menu.

/** The space between two notes on the list, for an older copy of the app, which shows it as a board. */
const NOTE_STEP = 120;

/** The boards archived themselves (not the ones inside them), newest first. */
export function archivedBoards(ws: Workspace): string[] {
  const list = ws.boards[ARCHIVE_ID];
  if (!list || ws.home === ARCHIVE_ID) return [];
  const notes = new Set(list.order.flatMap((id) => list.columns[id]?.cardIds ?? [id]));
  const at = new Map(Object.keys(ws.boards).map((id) => [archiveNote(id), id]));
  return [...notes].flatMap((note) => at.get(note) ?? []).filter((id) => id !== ws.home && id !== ARCHIVE_ID).reverse();
}

/** Whether board `id` is archived itself. */
export const isArchived = (ws: Workspace, id: string): boolean => archivedBoards(ws).includes(id);

/** `from` and every board inside them, however deep, never going into the boards in `not`. */
function reach(ws: Workspace, from: Iterable<string>, not: Set<string>): Set<string> {
  const out = new Set(from);
  for (const at of out) for (const to of boardLinks(ws.boards[at])) if (ws.boards[to] && !not.has(to)) out.add(to);
  return out;
}

/**
 * The boards archiving keeps out of the Boards menu: the archived ones and the boards inside them, except
 * those that home or another board still in the menu opens too. "Inside" is as the whole menu (boardTree)
 * shows it, so a card that goes back up to the board above doesn't take that one along.
 */
export function tuckedBoards(ws: Workspace): Set<string> {
  const archived = new Set(archivedBoards(ws));
  if (!archived.size) return archived;
  const under = new Set<string>();
  let from = Infinity; // how deep the archived board is whose rows these are
  for (const { id, depth } of boardTree(ws)) {
    if (depth <= from) from = archived.has(id) ? depth : Infinity;
    if (from < Infinity) under.add(id);
  }
  const stay = reach(ws, Object.keys(ws.boards).filter((id) => !under.has(id)), archived);
  return new Set([...under].filter((id) => !stay.has(id)));
}

/** The boards above board `id`, as the whole menu (boardTree) shows it. */
function above(ws: Workspace, id: string): string[] {
  const path: string[] = [];
  for (const row of boardTree(ws)) {
    path.length = row.depth;
    if (row.id === id) return path;
    path.push(row.id);
  }
  return [];
}

/** The boards that went out of the menu with archived board `id`. */
export function insideArchived(ws: Workspace, id: string): string[] {
  const tucked = tuckedBoards(ws);
  return [...reach(ws, [id], new Set([ws.home]))].filter((at) => at !== id && tucked.has(at));
}

/** The boards as the Boards menu lists them (boardTree), without the archived ones; the `open` board always stays. */
export function listedBoards(ws: Workspace, open: string): Workspace {
  const tucked = tuckedBoards(ws);
  tucked.delete(open);
  return tucked.size ? { ...ws, boards: Object.fromEntries(Object.entries(ws.boards).filter(([id]) => !tucked.has(id))) } : ws;
}

/** Archives board `id` (never home); the same object when it already is, or there is no such board. */
export function withArchived(ws: Workspace, id: string): Workspace {
  if (!ws.boards[id] || id === ws.home || id === ARCHIVE_ID || isArchived(ws, id)) return ws;
  const list = ws.boards[ARCHIVE_ID] ?? { ...createBoard(), name: 'Archived boards' };
  const note: NoteCard = { ...(createCard('note', archiveNote(id)) as NoteCard), text: shownName(ws.boards[id].name) };
  const next = addCard(list, note, { type: 'loose', x: 40, y: 40 + NOTE_STEP * Object.keys(list.cards).length });
  return { ...ws, boards: { ...ws.boards, [ARCHIVE_ID]: next } };
}

/**
 * Brings board `id` back to the Boards menu. When it is inside an archived board and nothing else opens
 * it, that one comes back too, or it still wouldn't show. The same object when neither is archived.
 */
export function withoutArchived(ws: Workspace, id: string): Workspace {
  const off = (ids: string[]): Workspace => {
    const boards = offArchive(ws.boards, ids);
    return boards === ws.boards ? ws : { ...ws, boards };
  };
  const alone = off([id]);
  if (!tuckedBoards(alone).has(id)) return alone;
  return off([id, ...above(ws, id)]);
}
