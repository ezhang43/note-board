import { shownCardIds } from './board';
import { newId, type MakeId } from './cards';
import { flatIds } from './checklist';
import { copyBlocks, freshCard } from './clipboard';
import { GRID } from './constants';
import { snapIf } from './geometry';
import { blockRect, topLevelRects, type MeasuredHeight } from './layout';
import { deepEqual } from './merge';
import type { Board, Card, Column, Point } from './types';
import { boardLinks, type Workspace } from './workspace';

// Moving cards and containers to another board (owner request, 2027-01-02, roadmap #21). The blocks keep their ids
// (so a shared card's comments stay with it) and everything on them; only where they are changes.

/** Blocks on their way to a board: loose cards and containers (`order`), the cards in those containers, and the id each of `order` had before (`was`). */
export type Moved = Pick<Board, 'cards' | 'columns' | 'order'> & { was: string[] };

/** Where blocks start on a board with nothing on it. */
const START: Point = { x: 40, y: 40 };

const idsOn = (card: Card): string[] => [
  card.id,
  ...(card.kind === 'todo' ? flatIds(card.items) : card.kind === 'completed' ? flatIds(card.groups.flatMap((g) => g.entries.map((e) => e.item))) : []),
];

/**
 * What blocks `ids` of `from` become on board `to`. Together they go left of everything there, level with its top: that
 * corner is what shows when a board opens, and nothing there has to move (its heights aren't known while it isn't drawn).
 * They keep their arrangement; cards that come out of a container are stacked beside it. A block with an id that `to`
 * already has gets new ones, so neither replaces the other. The Completed record never goes.
 */
export function movedBlocks(from: Board, ids: string[], to: Board, measured: MeasuredHeight, makeId: MakeId = newId): Moved {
  const entries = copyBlocks(from, ids);
  const rectOf = (id: string) => blockRect(from, id, measured)!;
  const own = entries.flatMap((e) => (e.kind === 'column' ? [rectOf(e.column.id)] : e.columnId ? [] : [rectOf(e.card.id)]));
  const stack = own.length ? { x: Math.max(...own.map((r) => r.x + r.w)) + GRID, y: Math.min(...own.map((r) => r.y)) } : { x: 0, y: 0 };
  const rects = entries.map((e) => {
    if (e.kind === 'column') return rectOf(e.column.id);
    if (!e.columnId) return rectOf(e.card.id);
    const r = { ...rectOf(e.card.id), ...stack };
    stack.y += r.h + GRID;
    return r;
  });
  const there = topLevelRects(to, () => undefined);
  const right = there.length ? Math.min(...there.map((r) => r.x)) - GRID : START.x + Math.max(...rects.map((r) => r.x + r.w)) - Math.min(...rects.map((r) => r.x));
  const top = there.length ? Math.min(...there.map((r) => r.y)) : START.y;
  const dx = right - Math.max(...rects.map((r) => r.x + r.w));
  const dy = top - Math.min(...rects.map((r) => r.y));

  const taken = new Set([...Object.keys(to.columns), ...Object.values(to.cards).flatMap(idsOn)]);
  const moved: Moved = { cards: {}, columns: {}, order: [], was: entries.map((e) => (e.kind === 'column' ? e.column.id : e.card.id)) };
  entries.forEach((e, i) => {
    const at = { x: snapIf(to.snap, rects[i].x + dx), y: snapIf(to.snap, rects[i].y + dy) };
    const all = e.kind === 'column' ? e.cards : [e.card];
    const clash = [...(e.kind === 'column' ? [e.column.id] : []), ...all.flatMap(idsOn)].some((id) => taken.has(id));
    const cards = clash ? all.map((c) => freshCard(c, makeId)) : all;
    for (const c of cards) moved.cards[c.id] = c;
    if (e.kind === 'column') {
      const col: Column = { ...e.column, ...at, id: clash ? makeId('c') : e.column.id, cardIds: cards.map((c) => c.id) };
      moved.columns[col.id] = col;
      moved.order.push(col.id);
    } else {
      moved.cards[cards[0].id] = { ...cards[0], ...at };
      moved.order.push(cards[0].id);
    }
  });
  return moved;
}

/**
 * Board `b` with the moved blocks on it. In an undo step of the board from when it still had some of them, they take the
 * place of those, so each is there once; any other card in a container they replace stays in it.
 */
export function putBlocks(b: Board, moved: Moved): Board {
  const others = (ids: string[]) => ids.filter((id) => !moved.cards[id] && !moved.columns[id]);
  const columns = Object.fromEntries(Object.values(b.columns).map((c) => [c.id, { ...c, cardIds: others(c.cardIds) }]));
  for (const c of Object.values(moved.columns)) columns[c.id] = { ...c, cardIds: [...c.cardIds, ...(columns[c.id]?.cardIds ?? [])] };
  return { ...b, cards: { ...b.cards, ...moved.cards }, columns, order: [...others(b.order), ...moved.order] };
}

/** Whether block `id` is on board `b` with everything on it as it is on `as`, wherever on the board it is now. */
export function sameBlock(b: Board, as: Pick<Board, 'cards' | 'columns'>, id: string): boolean {
  const same = (x: Card | Column | undefined, y: Card | Column) => deepEqual(x && { ...x, x: 0, y: 0 }, { ...y, x: 0, y: 0 });
  const col = as.columns[id];
  return col ? same(b.columns[id], col) && col.cardIds.every((c) => same(b.cards[c], as.cards[c])) : same(b.cards[id], as.cards[id]);
}

/** Boards `ids` and every board inside them: a card that opens one of them can't go on any of these (it would be inside itself). */
export function insideBoards(ws: Workspace, ids: string[]): Set<string> {
  const out = new Set(ids);
  for (const id of out) if (ws.boards[id]) boardLinks(ws.boards[id]).forEach((to) => out.add(to)); // a Set's loop goes on to what is added meanwhile
  return out;
}

/** The boards that blocks `ids` (containers with the cards in them) open. */
export const opensBoards = (b: Board, ids: string[]): string[] =>
  ids.flatMap((id) => (b.columns[id] ? shownCardIds(b, id) : [id])).flatMap((id) => (b.cards[id]?.kind === 'board' ? [b.cards[id].boardId] : []));
