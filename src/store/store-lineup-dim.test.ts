import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_DIM } from '../model/dim';
import { createStore } from './store';

// These are about moving and pushing blocks, worked out for the sizes blocks used to start at (new ones start bigger, 2027-01-02).
vi.mock('../model/constants', async (load) => ({ ...(await load<typeof import('../model/constants')>()), NEW_CARD_W: 240, NEW_COLUMN_W: 280, NEW_COLUMN_H: 220 }));

// Owner requests, 2027-01-02: "line up selected cards in one click" and "dim cards that don't match a filter".

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function store() {
  const s = createStore(null);
  s.setViewportSize({ width: 1200, height: 800 });
  return s;
}
type Store = ReturnType<typeof store>;

function noteAt(s: Store, x: number, y: number) {
  s.addCard('note');
  const id = s.getState().ui.selection[0];
  s.setMeasuredHeight(id, 100);
  s.startDrag('card', id, x, y);
  s.moveDrag(x, y, null);
  s.dropDrag(null);
  return id;
}
const at = (s: Store, id: string) => ({ x: s.getState().board.cards[id].x, y: s.getState().board.cards[id].y });

describe('Line up', () => {
  it('lines up the selected blocks, keeps them selected, and is one undo step', () => {
    const s = store();
    const [a, b] = [noteAt(s, 0, 0), noteAt(s, 600, 40)];
    s.select(a);
    s.pressBlock(b, true);
    s.lineUpSelection();
    expect(at(s, b)).toEqual({ x: 260, y: 0 });
    expect(s.getState().ui.selection).toEqual([a, b]);
    s.undo();
    expect(at(s, a)).toEqual({ x: 0, y: 0 });
    expect(at(s, b)).toEqual({ x: 600, y: 40 });
  });

  it('whatever it would cover moves out of the way, in the same undo step', () => {
    const s = store();
    const [a, b, z] = [noteAt(s, 0, 0), noteAt(s, 600, 40), noteAt(s, 260, 20)];
    s.select(a);
    s.pressBlock(b, true);
    s.lineUpSelection();
    expect(at(s, a)).toEqual({ x: 0, y: 0 });
    expect(at(s, b)).toEqual({ x: 260, y: 0 });
    const moved = at(s, z);
    expect(moved.x >= 500 || moved.y >= 100).toBe(true);
    s.undo();
    expect(at(s, z)).toEqual({ x: 260, y: 20 });
  });

  it('does nothing, and adds no undo step, with one block or blocks already in line', () => {
    const s = store();
    const [a, b] = [noteAt(s, 0, 0), noteAt(s, 260, 0)];
    const before = s.getState().board;
    s.select(a);
    s.lineUpSelection();
    s.pressBlock(b, true);
    s.lineUpSelection();
    expect(s.getState().board).toBe(before);
  });
});

describe('Dim all but', () => {
  it('is part of Search: kept while it is open, also when Ctrl+F is pressed again or other words are typed, and gone when it closes', () => {
    const s = store();
    s.openFind();
    s.setDim({ ...NO_DIM, open: true });
    s.setFindQuery('milk');
    s.setFindAll(true);
    s.openFind();
    expect(s.getState().ui.find).toMatchObject({ query: 'milk', all: true, dim: { open: true } });
    s.closeFind();
    s.openFind();
    expect(s.getState().ui.find?.dim).toBeUndefined();
  });

  it('changes nothing on the board and adds no undo step', () => {
    const s = store();
    noteAt(s, 0, 0);
    const before = s.getState();
    s.openFind();
    s.setDim({ ...NO_DIM, colors: ['mint'] });
    expect(s.getState().board).toBe(before.board);
    expect(s.getState().ui.canUndo).toBe(before.ui.canUndo);
  });
});
