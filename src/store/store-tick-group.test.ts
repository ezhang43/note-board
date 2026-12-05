import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flatIds } from '../model/checklist';
import type { TodoCard, TodoItem } from '../model/types';
import { announce, spoken } from './announce';
import { createStore } from './store';

// Ctrl+Shift+Enter in a checklist item (owner request, 2026-12-05, job 386): ticks the item's whole
// group (its top-level item and everything under it); pressed again on a fully ticked group it unticks it.

beforeEach(() => vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })); // reduced motion
afterEach(() => vi.unstubAllGlobals());

/** A list: a (a1 (a1x), a2), b, c. */
function setup() {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1200, height: 800 });
  s.addCard('todo');
  const cardId = s.getState().ui.selection[0];
  const list = () => s.getState().board.cards[cardId] as TodoCard;
  let at = list().items[0].id;
  const names = ['a', 'a1', 'a1x', 'a2', 'b', 'c'];
  for (const [i, n] of names.entries()) {
    if (i) {
      s.itemEnter(cardId, at);
      at = s.getState().ui.focusItem!;
    }
    s.setItemText(cardId, at, n);
  }
  const find = (items: TodoItem[], n: string): TodoItem | undefined => {
    for (const it of items) {
      if (it.text === n) return it;
      const inner = find(it.children, n);
      if (inner) return inner;
    }
    return undefined;
  };
  const id = (n: string) => find(list().items, n)!.id;
  s.itemTab(cardId, id('a1'), false);
  s.itemTab(cardId, id('a1x'), false);
  s.itemTab(cardId, id('a1x'), false);
  s.itemTab(cardId, id('a2'), false);
  const flatItem = (i: string) => find(list().items, list().items.length ? textOf(i) : '')!;
  const textOf = (i: string) => ['a', 'a1', 'a1x', 'a2', 'b', 'c'].find((n) => id(n) === i)!;
  const ticked = () => flatIds(list().items).filter((i) => flatItem(i).done).map(textOf).join(' ');
  return { s, cardId, id, ticked, list, flatItem };
}

describe('Ctrl+Shift+Enter in a checklist item', () => {
  it('ticks the whole group from a sub-item, keeps the cursor there, and is one undo step', () => {
    const { s, cardId, id, ticked } = setup();
    expect(ticked()).toBe('');
    s.tickGroupFromKeyboard(cardId, id('a1x'), 2);
    expect(ticked()).toBe('a a1 a1x a2');
    expect(s.getState().ui.focusItem).toBe(id('a1x'));
    expect(s.getState().ui.focusOffset).toBe(2);
    s.undo();
    expect(ticked()).toBe('');
  });

  it('pressed again, with the whole group ticked, unticks them all in one undo step', () => {
    const { s, cardId, id, ticked } = setup();
    s.tickGroupFromKeyboard(cardId, id('a2'), 0);
    s.tickGroupFromKeyboard(cardId, id('a'), 0);
    expect(ticked()).toBe('');
    s.undo();
    expect(ticked()).toBe('a a1 a1x a2');
  });

  it('with only some ticked, ticks the rest', () => {
    const { s, cardId, id, ticked } = setup();
    s.toggleItem(cardId, id('a1x'));
    s.tickGroupFromKeyboard(cardId, id('a2'), 0);
    expect(ticked()).toBe('a a1 a1x a2');
  });

  it('stamps the day on each item it ticks, and removes it again when unticking', () => {
    const { s, cardId, id, flatItem } = setup();
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(flatItem(id('a1x')).doneOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(flatItem(id('a1x')).doneOn).toBeUndefined();
  });

  it('on an item with no sub-items and no parent it acts like Ctrl+Enter', () => {
    const { s, cardId, id, ticked } = setup();
    s.tickGroupFromKeyboard(cardId, id('b'), 0);
    expect(ticked()).toBe('b');
    s.tickGroupFromKeyboard(cardId, id('b'), 0);
    expect(ticked()).toBe('');
  });

  it('on a lone item, several selected items make no difference either: only that item is ticked', () => {
    const { s, cardId, id, ticked } = setup();
    s.selectItemRange(cardId, id('b'), id('c'));
    s.tickGroupFromKeyboard(cardId, id('b'), 0);
    expect(ticked()).toBe('b');
  });

  it('says how many items it changed, and the item’s text for a lone one', () => {
    const { s, cardId, id } = setup();
    announce('');
    s.toggleItem(cardId, id('a1x'));
    s.tickGroupFromKeyboard(cardId, id('a'), 0);
    expect(spoken()).toBe('Ticked: 2 items'); // a1x and its parent a1 were ticked already
    s.tickGroupFromKeyboard(cardId, id('b'), 0);
    expect(spoken()).toBe('Ticked: b');
  });

  it('says how many items it ticked or unticked', () => {
    const { s, cardId, id } = setup();
    announce('');
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(spoken()).toBe('Ticked: 4 items');
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(spoken()).toBe('Unticked: 4 items');
  });

  it('ticks sub-items hidden in a fold too', () => {
    const { s, cardId, id, ticked } = setup();
    s.toggleFold(cardId, id('a'));
    s.tickGroupFromKeyboard(cardId, id('a'), 0);
    expect(ticked()).toBe('a a1 a1x a2');
  });

  it('changes nothing, and leaves the cursor, when the board can not be changed (an old version being looked at)', () => {
    const { s, cardId, id, ticked } = setup();
    s.previewVersion({ id: 'v', at: 0 } as never, s.getState().board);
    const focus = s.getState().ui.focusItem;
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(ticked()).toBe('');
    expect(s.getState().ui.focusItem).toBe(focus);
  });

  it('with several items selected, still acts on the typed-in item’s group only', () => {
    const { s, cardId, id, ticked } = setup();
    s.selectItemRange(cardId, id('b'), id('c'));
    s.tickGroupFromKeyboard(cardId, id('a1'), 0);
    expect(ticked()).toBe('a a1 a1x a2');
  });
});
