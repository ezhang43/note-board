import { GRID } from './constants';
import { snapIf } from './geometry';
import { blockRect, type MeasuredHeight } from './layout';
import type { Board, Rect } from './types';

// Line up (owner request 2027-01-02: "line up selected cards in one click"): the selected blocks go
// into neat rows and columns, each staying near where it was. Only ever on a press of the button.

/** Space between lined-up blocks, across and down. */
const LINE_UP_GAP = GRID;

interface Block {
  id: string;
  r: Rect;
}

/** Level with each other, give or take: they share at least a third of the shorter one's height. */
const beside = (a: Rect, b: Rect) => Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) >= Math.min(a.h, b.h) / 3;

/** How far apart the middles of the first and last block are, along one axis. */
const spread = (middles: number[]) => Math.max(...middles) - Math.min(...middles);

/** The blocks' rows, top to bottom, each left to right: every block in a row is level with all the others in it. */
function rowsOf(blocks: Block[]): Block[][] {
  const rows: Block[][] = [];
  for (const b of [...blocks].sort((p, q) => p.r.y - q.r.y || p.r.x - q.r.x)) {
    const row = rows.find((row) => row.every((o) => beside(o.r, b.r)));
    if (row) row.push(b);
    else rows.push([b]);
  }
  // No two level with each other: one row if they are spread more across than down, else one column.
  if (rows.length === blocks.length && spread(blocks.map(({ r }) => r.x + r.w / 2)) > spread(blocks.map(({ r }) => r.y + r.h / 2))) return [rows.flat().sort(byLeft)];
  return rows.map((row) => row.sort(byLeft));
}

const byLeft = (a: Block, b: Block) => a.r.x - b.r.x;

/**
 * Lines up the loose cards and containers among `ids`, from the top-left corner of the box around
 * them (on the grid when snapping is on). The longest row makes the columns; a block in a shorter
 * row goes under the nearest one, keeping its row's order. Tops are level along a row, left edges
 * down a column. Returns the same board when there are fewer than two, or nothing moves.
 */
export function lineUp(board: Board, ids: string[], measured: MeasuredHeight): Board {
  const blocks = ids.flatMap((id): Block[] => {
    const r = board.order.includes(id) ? blockRect(board, id, measured) : null;
    return r ? [{ id, r }] : [];
  });
  if (blocks.length < 2) return board;
  const rows = rowsOf(blocks);
  const longest = rows.reduce((a, b) => (b.length > a.length ? b : a));
  const placed = rows.map((row) => {
    let next = 0;
    return row.map(({ id, r }, i) => {
      let col = next;
      // The last columns are kept free for the rest of the row.
      for (let c = next + 1; c <= longest.length - (row.length - i); c++) if (Math.abs(longest[c].r.x - r.x) < Math.abs(longest[col].r.x - r.x)) col = c;
      next = col + 1;
      return { id, r, col };
    });
  });

  let x = snapIf(board.snap, Math.min(...blocks.map(({ r }) => r.x)));
  const top = snapIf(board.snap, Math.min(...blocks.map(({ r }) => r.y)));
  const lefts = longest.map((_, c) => {
    const left = x;
    x += Math.max(...placed.flat().flatMap((b) => (b.col === c ? [b.r.w] : []))) + LINE_UP_GAP;
    return left;
  });
  /** Where the next block in each column can start. */
  const free = longest.map(() => top);

  const cards = { ...board.cards };
  const columns = { ...board.columns };
  let moved = false;
  for (const row of placed) {
    // Level with the lowest start in the row, so a tall block only holds back what is under it.
    const y = Math.max(...row.map((b) => free[b.col]));
    for (const { id, r, col } of row) {
      free[col] = y + r.h + LINE_UP_GAP;
      if (r.x === lefts[col] && r.y === y) continue;
      moved = true;
      if (columns[id]) columns[id] = { ...columns[id], x: lefts[col], y };
      else cards[id] = { ...cards[id], x: lefts[col], y };
    }
  }
  return moved ? { ...board, cards, columns } : board;
}
