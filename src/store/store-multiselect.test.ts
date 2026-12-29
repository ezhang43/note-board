import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TodoCard } from '../model/types';
import { createStore } from './store';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A column with two lists ("one", "two" / "three"), and a loose list ("four"). */
function setup() {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1200, height: 800 });
  s.addColumn();
  const col = s.getState().ui.selection[0];
  const listIn = (texts: string[]) => {
    s.select(col);
    s.addCard('todo');
    const id = s.getState().ui.selection[0];
    let item = (s.getState().board.cards[id] as TodoCard).items[0].id;
    texts.forEach((t, i) => {
      if (i) {
        s.itemEnter(id, item);
        item = s.getState().ui.focusItem!;
      }
      s.setItemText(id, item, t);
    });
    return id;
  };
  const a = listIn(['one', 'two']);
  const b = listIn(['three']);
  s.clearSelection();
  s.addCard('todo');
  const loose = s.getState().ui.selection[0];
  const looseItem = (s.getState().board.cards[loose] as TodoCard).items[0].id;
  s.setItemText(loose, looseItem, 'four');
  const items = (id: string) => (s.getState().board.cards[id] as TodoCard).items;
  return { s, col, a, b, loose, items };
}

const picked = (s: ReturnType<typeof setup>['s']) => {
  const sel = s.getState().ui.itemSel;
  return sel?.lists ? sel.lists.map((l) => l.ids.length) : sel ? [sel.ids.length] : [];
};

describe('the Ctrl+A ladder (owner request)', () => {
  it('whole list, then the lists in the column, then the whole board', () => {
    const { s, a } = setup();
    s.selectWholeList(a);
    expect(picked(s)).toEqual([2]);
    s.selectAllStep();
    expect(picked(s)).toEqual([2, 1]);
    s.selectAllStep();
    expect(picked(s)).toEqual([2, 1, 1]);
    s.selectAllStep(); // stays at the whole board
    expect(picked(s)).toEqual([2, 1, 1]);
    s.clearItemSelection();
    expect(s.getState().ui.itemSel).toBeNull();
  });

  it('a loose list goes straight from the whole list to the whole board', () => {
    const { s, loose } = setup();
    s.selectWholeList(loose);
    s.selectAllStep();
    expect(picked(s)).toEqual([2, 1, 1]);
  });
});

describe('items selected in several lists', () => {
  it('Delete removes them from every list; ticking one ticks them all; one undo step each', () => {
    const { s, a, b, items } = setup();
    s.selectWholeList(a);
    s.selectAllStep(); // both lists in the column
    s.toggleItem(a, items(a)[0].id);
    expect(items(a).every((i) => i.done) && items(b).every((i) => i.done)).toBe(true);
    s.undo();
    expect(items(b)[0].done).toBe(false);
    s.selectWholeList(a);
    s.selectAllStep();
    expect(s.deleteSelectedItems()).toBe(true);
    expect(items(a).map((i) => i.text)).toEqual(['']);
    expect(items(b).map((i) => i.text)).toEqual(['']);
  });

  it('dragging from one list into the next card of the column selects across them', () => {
    const { s, col, a, b, items } = setup();
    s.selectAcross(col, { cardId: a, itemId: items(a)[1].id }, { cardId: b, itemId: items(b)[0].id });
    expect(picked(s)).toEqual([1, 1]);
  });

  it("an item's trash can removes the items from every list and puts the cursor in its own list (job 222)", () => {
    const { s, col, a, b, items } = setup();
    const one = items(a)[0].id;
    s.selectAcross(col, { cardId: a, itemId: items(a)[1].id }, { cardId: b, itemId: items(b)[0].id });
    s.trashItem(a, items(a)[1].id);
    expect(items(a).map((i) => i.text)).toEqual(['one']);
    expect(items(b).map((i) => i.text)).toEqual(['']);
    expect(s.getState().ui.focusItem).toBe(one);
    s.undo();
    expect(items(a).map((i) => i.text)).toEqual(['one', 'two']);
    expect(items(b).map((i) => i.text)).toEqual(['three']);
  });

  it('Delete with items selected puts the cursor in the item above too, so a second Delete never reaches the card (job 222)', () => {
    const { s, a, items } = setup();
    const one = items(a)[0].id;
    s.selectItemRange(a, items(a)[1].id, items(a)[1].id);
    expect(s.deleteSelectedItems()).toBe(true);
    expect(items(a).map((i) => i.text)).toEqual(['one']);
    expect(s.getState().ui.focusItem).toBe(one);
    expect(s.getState().ui.itemSel).toBeNull();
  });

  it('Delete with items selected in several lists puts the cursor in the list the selection started in (job 222)', () => {
    const { s, b, items } = setup();
    s.selectWholeList(b);
    s.selectAllStep(); // every list in the column
    expect(s.deleteSelectedItems()).toBe(true);
    expect(s.getState().ui.focusItem).toBe(items(b)[0].id);
  });

  it("the trash can says whether it deleted; on something that isn't a checklist nothing is cleared (job 222)", () => {
    const { s, a, items } = setup();
    s.selectItemRange(a, items(a)[0].id, items(a)[1].id);
    const sel = s.getState().ui.itemSel;
    expect(s.trashItem('no-such-card', 'x')).toBe(false);
    expect(s.getState().ui.itemSel).toBe(sel);
    expect(s.trashItem(a, items(a)[1].id)).toBe(true);
  });

  /** Puts the cursor in the text box of this checklist item, as the browser would. */
  const typeIn = (cardId: string, itemId: string) => {
    const row = { dataset: { itemId }, closest: () => ({ dataset: { cardId } }) };
    vi.stubGlobal('document', { activeElement: { isContentEditable: false, matches: () => true, closest: () => row } });
  };

  it('while typing in an item that stays, the trash can leaves the cursor there (job 222 review)', () => {
    const { s, a, b, items } = setup();
    try {
      typeIn(b, items(b)[0].id); // another list
      const before = s.getState().ui.focusItem;
      s.trashItem(a, items(a)[1].id);
      expect(items(a).map((i) => i.text)).toEqual(['one']);
      expect(s.getState().ui.focusItem).toBe(before);
      s.undo();
      s.focusTaken(s.getState().ui.focusItem!); // the undo asks the row typed in to take the cursor again; the browser does
      typeIn(a, items(a)[0].id); // the same list
      s.trashItem(a, items(a)[1].id);
      expect(s.getState().ui.focusItem).toBeNull(); // still no request to move it
      s.undo();
      s.focusTaken(s.getState().ui.focusItem!);
      typeIn(b, items(b)[0].id); // the item being typed in is the one removed: the cursor moves
      s.trashItem(b, items(b)[0].id);
      expect(s.getState().ui.focusItem).toBe(items(b)[0].id);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('with items selected in several lists, typing in one that goes: the cursor moves to the trash can\'s list (job 222 review)', () => {
    const { s, col, a, b, items } = setup();
    try {
      s.selectAcross(col, { cardId: a, itemId: items(a)[1].id }, { cardId: b, itemId: items(b)[0].id });
      typeIn(b, items(b)[0].id);
      s.trashItem(a, items(a)[1].id);
      expect(s.getState().ui.focusItem).toBe(items(a)[0].id);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('Tab does nothing across several lists', () => {
    const { s, a, items } = setup();
    s.selectWholeList(a);
    s.selectAllStep();
    const before = items(a);
    s.tabSelectedItems(false);
    expect(items(a)).toEqual(before);
  });
});

describe('Ctrl+A from some of a list\'s items', () => {
  it('takes the whole list first, then carries on up the ladder', () => {
    const { s, a, items } = setup();
    s.selectItemRange(a, items(a)[0].id, items(a)[0].id);
    expect(picked(s)).toEqual([1]);
    s.selectAllStep();
    expect(picked(s)).toEqual([2]);
    s.selectAllStep();
    expect(picked(s)).toEqual([2, 1]);
  });
});

describe('Ctrl+A in an item with sub-items (owner request, 2026-12-23)', () => {
  /** One loose list: "trip" with "pack" ("socks" under it) and "tickets" under it, then "milk". */
  function nested() {
    const { s, loose, items } = setup();
    s.itemEnter(loose, items(loose)[0].id);
    const texts = ['trip', 'pack', 'socks', 'tickets', 'milk'];
    s.setItemText(loose, items(loose)[0].id, texts[0]);
    const ids = [items(loose)[0].id, items(loose)[1].id];
    while (ids.length < 5) {
      s.itemEnter(loose, ids[ids.length - 1]);
      ids.push(s.getState().ui.focusItem!);
    }
    ids.forEach((id, i) => s.setItemText(loose, id, texts[i]));
    s.selectItemRange(loose, ids[1], ids[3]);
    s.tabSelectedItems(false); // pack, socks, tickets under trip
    s.selectItemRange(loose, ids[2], ids[2]);
    s.tabSelectedItems(false); // socks under pack
    s.clearItemSelection();
    const [trip, pack, socks, tickets, milk] = ids;
    expect(items(loose).map((i) => i.id)).toEqual([trip, milk]);
    expect(items(loose)[0].children.map((i) => i.id)).toEqual([pack, tickets]);
    expect(items(loose)[0].children[0].children.map((i) => i.id)).toEqual([socks]);
    return { s, loose, trip, pack, socks, tickets, milk, sel: () => s.getState().ui.itemSel?.ids };
  }

  it('takes the item and every level under it, then the whole list, then the board', () => {
    const { s, loose, trip, pack, socks, tickets, milk, sel } = nested();
    s.selectItemGroup(loose, trip);
    expect(sel()).toEqual([trip, pack, socks, tickets]);
    s.selectAllStep();
    expect(sel()).toEqual([trip, pack, socks, tickets, milk]);
    s.selectAllStep();
    expect(picked(s)).toEqual([2, 1, 5]);
  });

  it('from a nested parent takes only its own sub-items', () => {
    const { s, loose, pack, socks, sel } = nested();
    s.selectItemGroup(loose, pack);
    expect(sel()).toEqual([pack, socks]);
  });

  it('from a sub-item with nothing under it takes its parent and everything under that, then the whole list', () => {
    const { s, loose, trip, pack, socks, tickets, sel } = nested();
    s.selectItemGroup(loose, socks);
    expect(sel()).toEqual([pack, socks]);
    s.selectItemGroup(loose, tickets);
    expect(sel()).toEqual([trip, pack, socks, tickets]);
    s.selectAllStep();
    expect(sel()).toHaveLength(5);
  });

  it('takes the whole list from a top-level item with nothing showing under it: no sub-items, or folded', () => {
    const { s, loose, trip, milk, sel } = nested();
    s.selectItemGroup(loose, milk);
    expect(sel()).toHaveLength(5);
    s.clearItemSelection();
    s.toggleFold(loose, trip);
    s.selectItemGroup(loose, trip);
    expect(sel()).toEqual([trip, milk]);
  });
});
