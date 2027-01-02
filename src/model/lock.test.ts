import { describe, expect, it } from 'vitest';
import { safeToEdit } from '../../mcp/boards';
import { serializeWorkspace } from './workspace';
import { addCard, addColumn, blockOf, createBoard, layoutSnapshot, matchWidths, moveBlocksBy, restoreLayout, setSnap, shiftInColumn } from './board';
import { createCard, createColumn } from './cards';
import { copyBlocks, pasteBlocks } from './clipboard';
import { closeGaps, pushUp, settle, shiftRow, snapAll } from './layout';
import { lineUp } from './lineUp';
import { allLocked, isLocked, setLocked } from './lock';
import { mergeBoards } from './merge';
import { readBoard, serializeBoard } from './persist';
import { dropBoard, recordPushes, returnPushes } from './placement';
import { sanitizeBoardForPublic } from './publicPage';
import type { Board } from './types';

// Lock a card or container in place (owner request 2027-01-02: "lock a card in place").

const H = 100;
const measured = () => H;
/** Loose notes, 240 wide and 100 tall, as [id, x, y]; an id starting with "c" is a 280 wide container. */
function boardOf(places: [string, number, number][], locked: string[] = []): Board {
  let b: Board = { ...createBoard(), snap: false };
  for (const [id, x, y] of places) b = id.startsWith('c') ? addColumn(b, { ...createColumn(id), x, y }) : addCard(b, createCard('note', id), { type: 'loose', x, y });
  return setLocked(b, locked, true);
}
const at = (b: Board, id: string) => [blockOf(b, id)!.x, blockOf(b, id)!.y];

describe('locking and unlocking', () => {
  it('locks cards and containers, and unlocking leaves no trace', () => {
    const b = boardOf([['a', 0, 0], ['c1', 300, 0]]);
    const on = setLocked(b, ['a', 'c1', 'gone'], true);
    expect([isLocked(on, 'a'), isLocked(on, 'c1'), isLocked(on, 'gone')]).toEqual([true, true, false]);
    expect(allLocked(on, ['a', 'c1'])).toBe(true);
    expect(setLocked(on, ['a', 'c1'], false)).toEqual(b);
    expect('locked' in setLocked(on, ['a'], false).cards.a).toBe(false);
  });

  it('is the same board when nothing changes; no blocks at all are not "all locked"', () => {
    const b = boardOf([['a', 0, 0]], ['a']);
    expect(setLocked(b, ['a'], true)).toBe(b);
    expect(allLocked(b, [])).toBe(false);
  });
});

describe('a locked block stays where it is', () => {
  it('a block dropped, grown or resized onto it makes room itself, however it came there', () => {
    const b = boardOf([['L', 0, 0], ['a', 100, 20]], ['L']);
    for (const anchors of [[], ['a'], ['a', 'L']]) {
      const next = settle(b, measured, anchors);
      expect(at(next, 'L')).toEqual([0, 0]);
      expect(at(next, 'a')).not.toEqual([100, 20]);
    }
    const grown = settle(boardOf([['a', 0, 0], ['L', 0, 80]], ['L']), measured, ['a'], true);
    expect(at(grown, 'L')).toEqual([0, 80]);
    expect(at(grown, 'a')).toEqual([0, -30]);
  });

  it('two locked blocks over each other both stay', () => {
    const b = boardOf([['L', 0, 0], ['M', 20, 20]], ['L', 'M']);
    expect(settle(b, measured)).toBe(b);
  });

  it('a container dropped on a locked card goes beside it', () => {
    const b = boardOf([['c1', 600, 0], ['L', 0, 0]], ['L']);
    const { board } = dropBoard(b, { kind: 'column', id: 'c1', x: 20, y: 0, startX: 600, startY: 0, group: [] }, measured);
    expect(at(board, 'L')).toEqual([0, 0]);
    expect(at(board, 'c1')).not.toEqual([20, 0]);
  });

  it('a row sliding aside leaves it alone', () => {
    const b = boardOf([['a', 0, 0], ['L', 300, 0], ['d', 560, 0]], ['L']);
    // a grew to 400 wide, over L: nothing in the row slides (a moves itself, in settle).
    const wide = { ...b, cards: { ...b.cards, a: { ...b.cards.a, w: 400 } } };
    expect(shiftRow(wide, 'a', measured)).toBe(wide);
  });

  it('a block growing up over it does not push it', () => {
    const b = boardOf([['L', 0, 0], ['a', 0, 80]], ['L']);
    expect(pushUp(b, 'a', measured, 110)).toBe(b);
  });

  it('collapsing a block above it does not pull it up, and a block it was pushed from does not call it back', () => {
    const before = boardOf([['a', 0, 0], ['L', 0, 310], ['d', 300, 310]], ['L']);
    const snap = layoutSnapshot(before).at;
    const open = { a: 300, L: H, d: H };
    expect(at(closeGaps(before, snap, open, measured), 'L')).toEqual([0, 310]);
    expect(at(closeGaps(setLocked(before, ['L'], false), snap, open, measured), 'L')).toEqual([0, 110]);

    const was = boardOf([['a', 0, 0], ['L', 0, 120]]);
    const pushed = boardOf([['a', 0, 0], ['L', 0, 400]]);
    const pushes = recordPushes(undefined, was, pushed);
    expect(at(returnPushes(pushed, pushes, 'a', measured), 'L')).toEqual([0, 120]);
    expect(returnPushes(setLocked(pushed, ['L'], true), pushes, 'a', measured).cards.L.y).toBe(400);
  });

  it('Expand all after Collapse all opens it where it is', () => {
    const before = boardOf([['L', 0, 300]]);
    const after = setLocked(boardOf([['L', 0, 100]]), ['L'], true);
    const shut = { ...after, cards: { L: { ...after.cards.L, collapsed: true } } };
    const next = restoreLayout(shut, layoutSnapshot(before), layoutSnapshot(after));
    expect(next.cards.L).toMatchObject({ collapsed: false, y: 100 });
  });

  it('Snap to grid, Same width, Line up and moving a selection skip it; Same width can still take its width', () => {
    const b = boardOf([['L', 7, 7], ['a', 303, 13], ['d', 603, 3]], ['L']);
    expect(at(snapAll(setSnap(b, true)), 'L')).toEqual([7, 7]);
    expect(at(snapAll(setSnap(b, true)), 'a')).toEqual([300, 20]);

    const wide = { ...b, cards: { ...b.cards, a: { ...b.cards.a, w: 400 } } };
    expect(matchWidths(wide, ['a', 'L', 'd']).cards).toMatchObject({ L: { w: null }, d: { w: 400 } });
    const lockedWide = { ...b, cards: { ...b.cards, L: { ...b.cards.L, w: 400 } } };
    expect(matchWidths(lockedWide, ['L', 'a']).cards.a.w).toBe(400);

    const lined = lineUp(b, ['L', 'a', 'd'], measured);
    expect([at(lined, 'L'), at(lined, 'a'), at(lined, 'd')]).toEqual([[7, 7], [303, 3], [563, 3]]);
    expect(lineUp(b, ['L', 'a'], measured)).toBe(b);

    const moved = moveBlocksBy(b, ['L', 'a'], 20, 0);
    expect([at(moved, 'L'), at(moved, 'a')]).toEqual([[7, 7], [323, 13]]);
    expect(moveBlocksBy(b, ['L'], 20, 0)).toBe(b);
  });

  it('inside a container it keeps its place when it is moved by itself; the cards around it still move', () => {
    let b = addColumn(createBoard(), createColumn('c1'));
    for (const [i, id] of ['a', 'L', 'd'].entries()) b = addCard(b, createCard('note', id), { type: 'column', columnId: 'c1', index: i });
    b = setLocked(b, ['L'], true);
    expect(shiftInColumn(b, 'L', 1)).toBe(b);
    expect(shiftInColumn(b, 'a', 1).columns.c1.cardIds).toEqual(['L', 'a', 'd']);
  });
});

describe('saving a lock', () => {
  const b = boardOf([['a', 0, 0], ['c1', 300, 0]], ['a', 'c1']);

  it('reads back as it was; only a plain true is a lock', () => {
    const back = readBoard(serializeBoard(b))!;
    expect([isLocked(back, 'a'), isLocked(back, 'c1')]).toEqual([true, true]);
    const raw = JSON.parse(serializeBoard(b));
    raw.board.cards.a.locked = 'yes';
    raw.board.columns.c1.locked = false;
    const odd = readBoard(JSON.stringify(raw))!;
    expect(['locked' in odd.cards.a, 'locked' in odd.columns.c1]).toEqual([false, false]);
  });

  it('an older app, which leaves out a field it does not know, keeps the card whole and just lets it move', () => {
    // The older app's fallback is the same code path as any unknown field today.
    const raw = JSON.parse(serializeBoard(b));
    for (const block of [raw.board.cards.a, raw.board.columns.c1]) {
      delete block.locked;
      block.someNewField = true;
    }
    expect(readBoard(JSON.stringify(raw))).toEqual(setLocked(b, ['a', 'c1'], false));
  });

  it('two devices: one locks (or unlocks), the other edits the same card; both are kept', () => {
    const open = setLocked(b, ['a', 'c1'], false);
    const edited = { ...open, cards: { ...open.cards, a: { ...open.cards.a, text: 'new' } } } as Board;
    expect(mergeBoards(open, b, edited).cards.a).toMatchObject({ locked: true, text: 'new' });
    const editedLocked = setLocked(edited, ['a', 'c1'], true);
    const merged = mergeBoards(b, open, editedLocked);
    expect(merged.cards.a).toMatchObject({ text: 'new' });
    expect([isLocked(merged, 'a'), isLocked(merged, 'c1')]).toEqual([false, false]);
  });

  it('a copy is not locked, so it can be put where it belongs', () => {
    let n = 0;
    const { board, ids } = pasteBlocks(b, copyBlocks(b, ['a', 'c1']), 1, (p) => `${p}${n++}`);
    expect(ids.map((id) => isLocked(board, id))).toEqual([false, false]);
    expect(isLocked(board, 'a')).toBe(true);
  });

  it('a public page does not carry it', () => {
    expect(JSON.stringify(sanitizeBoardForPublic(b))).not.toContain('locked');
  });
});

describe('from the independent check', () => {
  it('Line up keeps a row together when a locked card is in the way: the block goes just past it', () => {
    const b = boardOf([['a', 0, 0], ['l', 320, 0], ['b', 640, 0]], ['l']);
    const once = lineUp(b, ['a', 'l', 'b'], measured);
    expect([at(once, 'a'), at(once, 'l'), at(once, 'b')]).toEqual([[0, 0], [320, 0], [580, 0]]);
    expect(lineUp(once, ['a', 'l', 'b'], measured)).toBe(once);
    expect(settle(once, measured)).toBe(once);
  });

  it('a card that grows into a locked one below goes to the nearest free space (as SPEC says)', () => {
    const b = boardOf([['a', 0, 200], ['l', 0, 310]], ['l']);
    const grown = settle(b, (id) => (id === 'a' ? 180 : H), ['a'], true);
    expect(at(grown, 'l')).toEqual([0, 310]);
    expect(at(grown, 'a')).not.toEqual([0, 200]);
  });

  it('the Claude extension built from this code may still change boards that hold a lock', () => {
    const raw = serializeWorkspace({ home: 'home', boards: { home: boardOf([['a', 0, 0]], ['a']) } });
    expect(safeToEdit(raw)).toEqual({ ok: true });
  });
});
