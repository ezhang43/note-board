import { blockOf, placementForNewCard } from './board';
import { CARD_W, COLUMN_W, GRID, NEW_BLOCK_H, NEW_CARD_W } from './constants';
import { topLevelRects, type MeasuredHeight } from './layout';
import type { Board, Size, View } from './types';
import { centreOf, screenToBoard } from './view';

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

/**
 * Before a new card is added in the phone's list: how far (screen pixels) to move the (unseen) board so that its
 * middle is just under everything on it, where a new card then lands, so it is the last one in the list too.
 * Null when the board stays: nothing on it, or the card goes into the selected container or under a card in one.
 */
export function panToListEnd(board: Board, kind: keyof typeof NEW_BLOCK_H, selected: string | null, measured: MeasuredHeight, view: View, size: Size) {
  const rects = topLevelRects(board, measured);
  if (!rects.length || (kind !== 'column' && placementForNewCard(board, selected))) return null;
  const w = kind === 'column' ? COLUMN_W : kind === 'board' ? CARD_W : NEW_CARD_W;
  const to = { x: Math.min(...rects.map((r) => r.x)) + w / 2, y: Math.max(...rects.map((r) => r.y + r.h)) + GRID + NEW_BLOCK_H[kind] / 2 };
  const now = screenToBoard(view, centreOf(size));
  return { dx: Math.round((now.x - to.x) * view.zoom), dy: Math.round((now.y - to.y) * view.zoom) };
}
