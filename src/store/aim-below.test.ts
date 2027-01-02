import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blockOf } from '../model/board';
import { listOrder, panToListEnd } from '../model/listOrder';
import { createStore } from './store';

// The phone's list (owner request 2027-01-02) adds a card at its end: under everything on the board.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const phone = () => {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 390, height: 732 });
  return s;
};
type S = ReturnType<typeof phone>;
const aim = (s: S, kind: 'note' | 'todo' | 'column' | 'board') => {
  const { board, ui, view } = s.getState();
  const pan = panToListEnd(board, kind, ui.selection.length === 1 ? ui.selection[0] : null, s.measuredHeight, view, { width: 390, height: 732 });
  if (pan) s.panBy(pan.dx, pan.dy);
};
const addLast = (s: S, kind: 'note' | 'todo' | 'column' | 'board') => {
  aim(s, kind);
  if (kind === 'column') s.addColumn(true);
  else if (kind === 'board') s.addBoardCard();
  else s.addCard(kind);
  vi.runAllTimers();
  const id = s.getState().ui.selection[0];
  s.clearSelection();
  return id;
};

describe('a card added in the phone’s list', () => {
  it('is the last one in the list, whatever its kind and wherever the board is', () => {
    const s = phone();
    s.addCard('note');
    const first = s.getState().ui.selection[0];
    s.clearSelection();
    s.panBy(-3000, 2500); // looking at a far corner
    s.zoomAt({ x: 10, y: 10 }, 0.5);
    const added = (['note', 'column', 'todo', 'board', 'note'] as const).map((k) => addLast(s, k));
    expect(listOrder(s.getState().board)).toEqual([first, ...added]);
    const { board } = s.getState();
    const x = blockOf(board, first)!.x;
    for (const id of added) expect(Math.abs(blockOf(board, id)!.x - x)).toBeLessThanOrEqual(40); // one column, on the grid (a narrower container is centred under the first card)
  });

  it('goes into the selected container, and the board stays where it is', () => {
    const s = phone();
    s.addColumn(true);
    const col = s.getState().ui.selection[0];
    s.select(col);
    const before = s.getState().view;
    aim(s, 'note');
    expect(s.getState().view).toEqual(before);
    s.addCard('note');
    expect(s.getState().board.columns[col].cardIds).toHaveLength(1);
  });

  it('on an empty board goes to the middle of the screen, as usual', () => {
    const s = phone();
    const before = s.getState().view;
    aim(s, 'note');
    expect(s.getState().view).toEqual(before);
  });
});
