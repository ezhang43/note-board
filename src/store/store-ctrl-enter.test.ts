import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoCard } from '../model/types';
import { createStore } from './store';

// Ctrl+Enter in a checklist item (owner request, 2026-10-15): ticks it like its Done box. The cursor
// never moves on to another item (owner request, 2026-11-09): it stays in the item, ticked or unticked.

beforeEach(() => vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) })); // reduced motion
afterEach(() => vi.unstubAllGlobals());

function setup(names: string[]) {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1200, height: 800 });
  s.addCard('todo');
  const cardId = s.getState().ui.selection[0];
  const list = () => s.getState().board.cards[cardId] as TodoCard;
  let at = list().items[0].id;
  for (const [i, n] of names.entries()) {
    if (i) {
      s.itemEnter(cardId, at);
      at = s.getState().ui.focusItem!;
    }
    s.setItemText(cardId, at, n);
  }
  const id = (n: string) => list().items.find((i) => i.text === n)!.id;
  const texts = () => list().items.map((i) => `${i.done ? '+' : ''}${i.text}`).join(' ');
  return { s, cardId, id, texts };
}

describe('Ctrl+Enter in a checklist item', () => {
  it('ticks it, keeps the cursor in it (not on the item below), and is one undo step', () => {
    const { s, cardId, id, texts } = setup(['a', 'b', 'c']);
    s.tickFromKeyboard(cardId, id('b'), 1);
    expect(texts()).toBe('a +b c');
    expect(s.getState().ui.focusItem).toBe(id('b'));
    expect(s.getState().ui.focusOffset).toBe(1);
    s.undo();
    expect(texts()).toBe('a b c');
  });

  it('from the last open item, the cursor stays in it too (not the one above)', () => {
    const { s, cardId, id } = setup(['a', 'b']);
    s.tickFromKeyboard(cardId, id('b'), 0);
    expect(s.getState().ui.focusItem).toBe(id('b'));
  });

  it('a Delete right after a tick removes just that item, wherever open items are', () => {
    const { s, cardId, id, texts } = setup(['a', 'b', 'c']);
    s.tickFromKeyboard(cardId, id('b'), 1);
    s.deleteTickedItem(cardId, s.getState().ui.focusItem!);
    expect(texts()).toBe('a c');
  });

  it('with the items selected, it ticks them all and the cursor stays in the item it was pressed in', () => {
    const { s, cardId, id, texts } = setup(['a', 'b', 'c']);
    s.selectWholeList(cardId);
    s.tickFromKeyboard(cardId, id('b'), 1);
    expect(texts()).toBe('+a +b +c');
    expect(s.getState().ui.focusItem).toBe(id('b'));
  });

  it('ticking an item that has an open sub-item keeps the cursor in the item, not in the sub-item', () => {
    const { s, cardId, id } = setup(['a', 'b']);
    s.itemEnter(cardId, id('a')); // new first sub-item of "a"
    s.tickFromKeyboard(cardId, id('a'), 0);
    expect(s.getState().ui.focusItem).toBe(id('a'));
  });

  it('with no open item left, the cursor stays in the item just ticked, so a Delete never reaches the list', () => {
    const { s, cardId, id, texts } = setup(['a', 'b']);
    s.toggleItem(cardId, id('a'));
    s.tickFromKeyboard(cardId, id('b'), 1);
    expect(texts()).toBe('+a +b');
    expect(s.getState().ui.focusItem).toBe(id('b'));
    expect(s.getState().ui.focusOffset).toBe(1);
    expect(s.getState().ui.selection).toEqual([cardId]);
    // The next Delete removes just that ticked item (the card stays).
    s.deleteTickedItem(cardId, id('b'));
    expect(texts()).toBe('+a');
    expect(s.getState().board.cards[cardId]).toBeDefined();
  });

  it('a list of one item: ticking it keeps the cursor in it', () => {
    const { s, cardId, id } = setup(['a']);
    s.tickFromKeyboard(cardId, id('a'), 0);
    expect(s.getState().ui.focusItem).toBe(id('a'));
    expect(s.getState().ui.selection).toEqual([cardId]);
  });

  it('on a ticked item it unticks it and the cursor stays in it, where it was', () => {
    const { s, cardId, id, texts } = setup(['a', 'b']);
    s.toggleItem(cardId, id('a'));
    s.tickFromKeyboard(cardId, id('a'), 1);
    expect(texts()).toBe('a b');
    expect(s.getState().ui.focusItem).toBe(id('a'));
    expect(s.getState().ui.focusOffset).toBe(1);
  });
});

describe('Ctrl+Enter with items selected, not typing (owner request, 2026-12-23)', () => {
  it('ticks every selected item in one undo step and keeps them selected; again unticks them', () => {
    const { s, cardId, id, texts } = setup(['a', 'b', 'c', 'd']);
    s.selectItemRange(cardId, id('a'), id('c'));
    s.tickSelectedItems();
    expect(texts()).toBe('+a +b +c d');
    expect(s.getState().ui.itemSel?.ids).toHaveLength(3);
    s.undo();
    expect(texts()).toBe('a b c d');
    s.selectItemRange(cardId, id('a'), id('c'));
    s.tickSelectedItems();
    s.tickSelectedItems();
    expect(texts()).toBe('a b c d');
  });

  it('with some already ticked, the first one included, it completes the rest', () => {
    const { s, cardId, id, texts } = setup(['a', 'b', 'c']);
    s.toggleItem(cardId, id('a'));
    s.selectWholeList(cardId);
    s.tickSelectedItems();
    expect(texts()).toBe('+a +b +c');
  });

  it('works on one selected item, and across several lists', () => {
    const { s, cardId, id, texts } = setup(['a', 'b']);
    s.selectItemRange(cardId, id('b'), id('b'));
    s.tickSelectedItems();
    expect(texts()).toBe('a +b');
    s.clearSelection();
    s.addCard('todo');
    const other = s.getState().ui.selection[0];
    const items = () => (s.getState().board.cards[other] as TodoCard).items;
    s.setItemText(other, items()[0].id, 'x');
    s.selectWholeList(other);
    s.selectAllStep(); // every list on the board
    s.tickSelectedItems();
    expect(texts()).toBe('+a +b');
    expect(items()[0].done).toBe(true);
  });

  it('does nothing with nothing selected', () => {
    const { s, texts } = setup(['a']);
    s.clearItemSelection();
    s.tickSelectedItems();
    expect(texts()).toBe('a');
  });
});
