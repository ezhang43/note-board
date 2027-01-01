import { addColumn, columnOf, deleteBlocks, moveCard, topLevelOf } from './board';
import { createColumn } from './cards';
import { CARD_W, COLUMN_W, NEW_BLOCK_H } from './constants';
import { ARCHIVE_TITLE, archivedHabits, habitList, isArchive, isHabit } from './habits';
import { spotForNewBlock } from './layout';
import type { Board, Point } from './types';

// Rearranging and archiving habits (owner request, 2027-01-02). Both use what every board already has,
// so the saved format is unchanged: the list's order is the Habits board's order, and an archived habit
// is its own card, untouched, moved into a container titled "Archived" on that board.

/** A free spot for a new habit's card (with guessed heights, as the board isn't drawn; tidied if it is ever opened). */
export const habitSpot = (board: Board): Point => spotForNewBlock(board, CARD_W, NEW_BLOCK_H.todo, { x: 0, y: 0 }, () => undefined);

/** The habit moved to place `to` in the list (0 is the top; past the ends counts as the end). Unchanged if it is there already. */
export function moveHabit(board: Board, id: string, to: number): Board {
  const ids = habitList(board).map((h) => h.id);
  const from = ids.indexOf(id);
  const rest = ids.filter((i) => i !== id);
  const at = Math.max(0, Math.min(to, rest.length));
  if (from < 0 || at === from) return board;
  // In a container the person made it stays there while it can, and a habit goes into one only between two that are
  // in it; anywhere else it is loose, beside them. So only the order changes, not what is grouped with what.
  const home = columnOf(board, id);
  const [above, below] = [rest[at - 1], rest[at]];
  const [over, under] = [above, below].map((i) => (i ? columnOf(board, i) : null));
  const into = over && (over.id === under?.id || over.id === home?.id) ? over : under && under.id === home?.id ? under : null;
  const spotIn = (list: string[], aboveId: string | undefined, belowId: string) => (aboveId ? list.indexOf(aboveId) + 1 : list.indexOf(belowId));
  if (into) {
    const index = spotIn(into.cardIds.filter((i) => i !== id), into === over ? above : undefined, below);
    return moveCard(board, id, { type: 'column', columnId: into.id, index });
  }
  const loose = home ? moveCard(board, id, { type: 'loose', ...habitSpot(board) }) : board;
  const order = loose.order.filter((i) => i !== id);
  order.splice(spotIn(order, above && topLevelOf(board, above), topLevelOf(board, below)), 0, id);
  return { ...loose, order };
}

/** The habit taken out of the list into the Archived container (made if there is none), on top of those archived before it. */
export function archiveHabit(board: Board, id: string): Board {
  const habit = board.cards[id];
  if (!habit || !isHabit(habit) || archivedHabits(board).includes(habit)) return board;
  let next = board;
  let archive = Object.values(board.columns).find(isArchive);
  if (!archive) {
    archive = { ...createColumn(), title: ARCHIVE_TITLE, ...spotForNewBlock(board, COLUMN_W, NEW_BLOCK_H.column, { x: 0, y: 0 }, () => undefined) };
    next = addColumn(board, archive);
  }
  return moveCard(next, id, { type: 'column', columnId: archive.id, index: 0 });
}

/** The board without its Archived container `id` once nothing is left in it. */
const withoutEmpty = (board: Board, id: string | undefined): Board => {
  const column = id ? board.columns[id] : undefined;
  return column && isArchive(column) && !column.cardIds.length ? deleteBlocks(board, [column.id]) : board;
};

/** An archived habit back in the list, at the end. */
export function restoreHabit(board: Board, id: string): Board {
  if (!archivedHabits(board).some((h) => h.id === id)) return board;
  const from = columnOf(board, id)?.id;
  return withoutEmpty(moveCard(board, id, { type: 'loose', ...habitSpot(board) }), from);
}

/** The board without the habit, archived or not. */
export function deleteHabit(board: Board, id: string): Board {
  const habit = board.cards[id];
  if (!habit || !isHabit(habit)) return board;
  const from = columnOf(board, id)?.id;
  return withoutEmpty(deleteBlocks(board, [id]), from);
}
