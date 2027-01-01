import { shownName } from './board';
import { isPermanent, newId, type MakeId } from './cards';
import { isWontDo, untick } from './checklist';
import { freshCard } from './clipboard';
import { HABITS_NAME } from './habits';
import { JOURNAL_NAME } from './journal';
import { CHECKLIST_NAME } from './mainChecklist';
import type { Board, Card, Column, TodoItem } from './types';
import { boardLinks, type Workspace } from './workspace';

// Duplicating a whole board (owner request, 2027-01-02): a separate copy, with the boards inside it
// copied too, so a change on one never shows on the other.

/** Board `id`, then every board inside it, however deep. Never the home board (unless it is `id`): a card that opens home keeps opening it. */
function boardsToCopy(ws: Workspace, id: string): string[] {
  const out = new Set([id]);
  for (const at of out) for (const to of boardLinks(ws.boards[at])) if (ws.boards[to] && to !== ws.home) out.add(to);
  return [...out];
}

const anyTicked = (items: TodoItem[]): boolean => items.some((i) => i.done || isWontDo(i) || anyTicked(i.children));

/** What duplicating board `id` would take along, for the question asked first. */
export function copyFacts(ws: Workspace, id: string): { inside: number; ticked: boolean; cleanedUp: boolean } {
  const ids = ws.boards[id] ? boardsToCopy(ws, id) : [];
  const cards = ids.flatMap((at) => Object.values(ws.boards[at].cards));
  return {
    inside: Math.max(0, ids.length - 1),
    ticked: cards.some((c) => c.kind === 'todo' && anyTicked(c.items)),
    cleanedUp: cards.some((c) => c.kind === 'completed' && c.groups.length > 0),
  };
}

/** Changes fresh copies of items in place: none keeps the day it was ticked (it was finished once, not twice); `untickAll` opens them all, Won’t do ones too. */
function restart(items: TodoItem[], untickAll: boolean): void {
  for (const i of items) {
    if (untickAll) untick(i);
    else delete i.doneOn;
    restart(i.children, untickAll);
  }
}

/** One board with fresh ids throughout; `opens` gives the copy of a board its cards open. The Completed card stays behind, as in copy and paste. */
function copyBoard(board: Board, name: string, opens: Map<string, string>, untickAll: boolean, makeId: MakeId): Board {
  const ids = new Map<string, string>();
  const cards: Record<string, Card> = {};
  for (const card of Object.values(board.cards)) {
    if (isPermanent(card)) continue;
    const copy = freshCard(card, makeId);
    if (copy.kind === 'todo') restart(copy.items, untickAll);
    if (copy.kind === 'board') copy.boardId = opens.get(copy.boardId) ?? copy.boardId;
    ids.set(card.id, copy.id);
    cards[copy.id] = copy;
  }
  const moved = (old: string[]) => old.flatMap((id) => ids.get(id) ?? []);
  const columns: Record<string, Column> = {};
  for (const col of Object.values(board.columns)) {
    const id = makeId('c');
    ids.set(col.id, id);
    columns[id] = { ...structuredClone(col), id, cardIds: moved(col.cardIds) };
  }
  return {
    ...board,
    name,
    cards,
    columns,
    order: moved(board.order),
    ...(board.scenes ? { scenes: board.scenes.map((s) => ({ ...s, id: makeId('sc') })) } : {}),
  };
}

/** Boards with these names belong to the Journal, Habits and Checklist panels: an inner copy gets “ copy” too, so a panel never takes it for its own. */
const PANEL_NAMES = [JOURNAL_NAME, HABITS_NAME, CHECKLIST_NAME];

/**
 * A separate copy of board `id`, named “… copy”, and of every board inside it (under their own names).
 * `boards` are the new boards only, by id; `id` is the copy's. Null when there is no such board.
 */
export function duplicateBoards(ws: Workspace, id: string, untickAll: boolean, makeId: MakeId = newId): { id: string; boards: Record<string, Board> } | null {
  if (!ws.boards[id]) return null;
  const opens = new Map(boardsToCopy(ws, id).map((old) => [old, makeId('b')]));
  const boards: Record<string, Board> = {};
  for (const [old, made] of opens) {
    const { name } = ws.boards[old];
    boards[made] = copyBoard(ws.boards[old], old === id || PANEL_NAMES.includes(name) ? `${shownName(name)} copy` : name, opens, untickAll, makeId);
  }
  return { id: opens.get(id)!, boards };
}
