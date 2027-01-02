import type { Board, Card, Column } from './types';

// Lock a card or container in place (owner request 2027-01-02: "lock a card in place"). It can't be
// moved or resized, by hand or by whatever else makes room on the board; everything else about it
// works as usual. A container's lock is its own: the cards in it move unless they are locked too.

export const isLocked = (board: Board, id: string): boolean => !!(board.columns[id] ?? board.cards[id])?.locked;

/** Whether every listed block is locked (false for none at all). */
export const allLocked = (board: Board, ids: string[]): boolean => ids.length > 0 && ids.every((id) => isLocked(board, id));

/** Locks or unlocks the listed cards and containers. An unlocked one carries no trace of it. */
export function setLocked(board: Board, ids: string[], locked: boolean): Board {
  const change = <T extends Card | Column>({ locked: _was, ...rest }: T): T => (locked ? { ...rest, locked } : rest) as T;
  const cards = { ...board.cards };
  const columns = { ...board.columns };
  let changed = false;
  for (const id of ids) {
    if (isLocked(board, id) === locked || !(columns[id] ?? cards[id])) continue;
    changed = true;
    if (columns[id]) columns[id] = change(columns[id]);
    else cards[id] = change(cards[id]);
  }
  return changed ? { ...board, cards, columns } : board;
}
