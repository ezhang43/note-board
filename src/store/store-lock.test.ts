import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from './store';

// Lock a card or container in place (owner request 2027-01-02): the actions behind the button and the drag.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup() {
  const s = createStore(null);
  s.setViewportSize({ width: 1200, height: 800 });
  const add = () => {
    s.addCard('note');
    return s.getState().ui.selection[0];
  };
  return { s, add };
}
const card = (s: ReturnType<typeof createStore>, id: string) => s.getState().board.cards[id];

describe('locking', () => {
  it('locks every selected block, or unlocks them when all are locked; one undo step each', () => {
    const { s, add } = setup();
    const [a, b] = [add(), add()];
    s.select(a);
    s.toggleLock();
    s.pressBlock(b, true);
    s.toggleLock(); // one of the two is open: lock both
    expect([card(s, a).locked, card(s, b).locked]).toEqual([true, true]);
    s.toggleLock();
    expect([card(s, a).locked, card(s, b).locked]).toEqual([undefined, undefined]);
    s.undo();
    expect([card(s, a).locked, card(s, b).locked]).toEqual([true, true]);
  });

  it('does nothing with nothing selected', () => {
    const { s, add } = setup();
    add();
    s.clearSelection();
    const before = s.getState().board;
    s.toggleLock();
    expect(s.getState().board).toBe(before);
  });

  it('the padlock unlocks just its own block', () => {
    const { s, add } = setup();
    const [a, b] = [add(), add()];
    s.select(a);
    s.pressBlock(b, true);
    s.toggleLock();
    s.unlock(a);
    expect([card(s, a).locked, card(s, b).locked]).toEqual([undefined, true]);
  });

  it('a drag does not start on a locked block, and a selection dragged along leaves it behind', () => {
    const { s, add } = setup();
    const [a, b] = [add(), add()];
    s.select(a);
    s.toggleLock();
    s.startDrag('card', a, card(s, a).x, card(s, a).y);
    expect(s.getState().ui.drag).toBeNull();
    s.pressBlock(b, true);
    s.startDrag('card', b, card(s, b).x, card(s, b).y);
    expect(s.getState().ui.drag!.group).toEqual([]);
  });
});
