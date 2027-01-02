import { GRID } from './constants';
import { overlaps, snapIf } from './geometry';
import { blockRect, type MeasuredHeight } from './layout';
import { isLocked } from './lock';
import type { Board, Rect } from './types';

// Line up (owner request 2027-01-02: "line up selected cards in one click"): the selected blocks go
// into neat rows and columns, each staying near where it was. Only ever on a press of the button.

/** Space between lined-up blocks, across and down. */
const LINE_UP_GAP = GRID;
/** Two or three do for almost any board; this only stops a layout that never settles. */
const MOST_PASSES = 10;

interface Block {
  id: string;
  r: Rect;
}

/** In line with each other, give or take: along one axis they share at least a third of the shorter one's length. */
const share = (a: number, aSize: number, b: number, bSize: number) => Math.min(a + aSize, b + bSize) - Math.max(a, b) >= Math.min(aSize, bSize) / 3;
const beside = (a: Rect, b: Rect) => share(a.y, a.h, b.y, b.h);
const above = (a: Rect, b: Rect) => share(a.x, a.w, b.x, b.w);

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
 * The left edge, now, of each column, left to right: the longest row makes them, and a block that is
 * under none of those makes one of its own. No two blocks beside each other: the longest row alone.
 */
function columnsOf(rows: Block[][]): number[] {
  const longest = rows.reduce((a, b) => (b.length > a.length ? b : a));
  const heads = longest.map(({ r }) => r);
  if (longest.length > 1) for (const { r } of rows.flat()) if (!heads.some((h) => above(h, r))) heads.push(r);
  return heads.map(({ x }) => x).sort((a, b) => a - b);
}

/** One pass: where each block goes, in the blocks' rows and columns as they are now. */
function pass(blocks: Block[], walls: Rect[], snap: boolean): Block[] {
  const rows = rowsOf(blocks);
  const cols = columnsOf(rows);
  const placed = rows.map((row) => {
    let next = 0;
    return row.map((b, i) => {
      let col = next;
      // The nearest column; the last ones are kept free for the rest of the row.
      for (let c = next + 1; c <= cols.length - (row.length - i); c++) if (Math.abs(cols[c] - b.r.x) < Math.abs(cols[col] - b.r.x)) col = c;
      next = col + 1;
      return { ...b, col };
    });
  });
  let x = Math.min(...blocks.map(({ r }) => r.x));
  const top = Math.min(...blocks.map(({ r }) => r.y));
  const lefts = cols.map((_, c) => {
    const left = x;
    x += Math.max(...placed.flat().flatMap((b) => (b.col === c ? [b.r.w] : []))) + LINE_UP_GAP;
    return left;
  });
  /** Where the next block in each column can start. */
  const free = cols.map(() => top);
  return placed.flatMap((row) => {
    // Level with the lowest start in the row, so a tall block only holds back what is under it.
    const y = Math.max(...row.map((b) => free[b.col]));
    // Where the row can go on from, once a locked block has pushed one of its blocks along.
    let from = -Infinity;
    return row.map(({ id, r, col }) => {
      free[col] = y + r.h + LINE_UP_GAP;
      let x = Math.max(lefts[col], from);
      // A locked block stays, so this one goes just past it, still in its row.
      for (let wall; (wall = walls.find((w) => overlaps({ ...r, x, y }, w, LINE_UP_GAP - 1))); ) {
        x = wall.x + wall.w + LINE_UP_GAP;
        if (snap) x = Math.ceil(x / GRID) * GRID;
        from = x + r.w + LINE_UP_GAP;
      }
      if (from > -Infinity) from = x + r.w + LINE_UP_GAP;
      return { id, r: { ...r, x, y } };
    });
  });
}

/**
 * Lines up the loose cards and containers among `ids`, from the top-left corner of the box around
 * them (on the grid when snapping is on). A block goes under the nearest column, keeping its row's
 * order. Tops are level along a row, left edges down a column. Returns the same board when there are
 * fewer than two, or nothing moves. Locked ones are left out.
 */
export function lineUp(board: Board, ids: string[], measured: MeasuredHeight): Board {
  const start = ids.flatMap((id): Block[] => {
    const r = board.order.includes(id) && !isLocked(board, id) ? blockRect(board, id, measured) : null;
    return r ? [{ id, r }] : [];
  });
  if (start.length < 2) return board;
  const left = Math.min(...start.map(({ r }) => r.x));
  const top = Math.min(...start.map(({ r }) => r.y));
  const [dx, dy] = [snapIf(board.snap, left) - left, snapIf(board.snap, top) - top];
  let blocks = start.map(({ id, r }) => ({ id, r: { ...r, x: r.x + dx, y: r.y + dy } }));
  const walls = board.order.flatMap((id) => (isLocked(board, id) ? [blockRect(board, id, measured)!] : []));
  // Blocks can come level with each other as the gaps close, so go on until nothing moves: a second press then does nothing.
  for (let i = 0; i < MOST_PASSES; i++) {
    const was = new Map(blocks.map(({ id, r }) => [id, r]));
    blocks = pass(blocks, walls, board.snap);
    if (blocks.every(({ id, r }) => r.x === was.get(id)!.x && r.y === was.get(id)!.y)) break;
  }

  const cards = { ...board.cards };
  const columns = { ...board.columns };
  let moved = false;
  for (const { id, r } of blocks) {
    const block = columns[id] ?? cards[id];
    if (block.x === r.x && block.y === r.y) continue;
    moved = true;
    if (columns[id]) columns[id] = { ...columns[id], x: r.x, y: r.y };
    else cards[id] = { ...cards[id], x: r.x, y: r.y };
  }
  return moved ? { ...board, cards, columns } : board;
}
