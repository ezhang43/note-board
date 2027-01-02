import { blockOf } from './board';
import type { Board } from './types';

/** Blocks whose tops are less than this below the first one of their row are read as one row (board pixels). */
const ROW = 60;

/**
 * The containers and loose cards of a board in reading order: row by row from the top, each row from
 * left to right. The phone's list shows them in this order (owner request 2027-01-02). The Completed
 * record is never drawn, so it isn't in it.
 */
export function listOrder(board: Board): string[] {
  const blocks = board.order
    .filter((id) => blockOf(board, id) && board.cards[id]?.kind !== 'completed')
    .map((id) => ({ id, x: blockOf(board, id)!.x, y: blockOf(board, id)!.y }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: (typeof blocks)[] = [];
  for (const b of blocks) {
    const row = rows[rows.length - 1];
    if (row && b.y - row[0].y < ROW) row.push(b);
    else rows.push([b]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y).map((b) => b.id));
}
