import { describe, expect, it } from 'vitest';
import * as B from './board';
import { createCard } from './cards';
import * as C from './checklist';
import type { Board, TodoCard, TodoItem } from './types';

/** Shorthand: it('a', [it('b')]) builds an item with id and text "a". */
function item(id: string, children: TodoItem[] = [], done = false): TodoItem {
  return { id, text: id, done, children };
}
const ids = (items: TodoItem[]): string => items.map((i) => (i.children.length ? `${i.id}(${ids(i.children)})` : i.id)).join(' ');

let n = 0;
const makeId = (p: string) => `${p}${++n}`;

/*
  a
    a1
    a2
  b
  c (done)
    c1
*/
const sample = () => [item('a', [item('a1'), item('a2')]), item('b'), item('c', [item('c1')], true)];

describe('reading a list', () => {
  it('shows items in their order, ticked ones in place (job 200)', () => {
    expect(C.flatIds([item('x', [], true), item('y')])).toEqual(['x', 'y']);
    expect(C.flatIds(sample())).toEqual(['a', 'a1', 'a2', 'b', 'c', 'c1']);
  });

  it('a range runs across open and completed items, either direction', () => {
    expect(C.itemRange(sample(), 'a2', 'c')).toEqual(['a2', 'b', 'c']);
    expect(C.itemRange(sample(), 'c1', 'b')).toEqual(['b', 'c', 'c1']);
  });

  it('roots skip items already inside another selected item', () => {
    expect(C.rootsOf(sample(), ['a1', 'a', 'b'])).toEqual(['a', 'b']);
  });
});

describe('Enter, Tab, Shift+Tab, Backspace', () => {
  it('Tab nests an item (with its sub-items) under the one above', () => {
    expect(ids(C.indentItem(sample(), 'b')!)).toBe('a(a1 a2 b) c(c1)');
    expect(ids(C.indentItem(sample(), 'a2')!)).toBe('a(a1(a2)) b c(c1)');
  });

  it('Tab does nothing for the first item at its level', () => {
    expect(C.indentItem(sample(), 'a')).toBeNull();
    expect(C.indentItem(sample(), 'a1')).toBeNull();
  });

  it('a top-level item nests under the item right above it, a ticked one too, which is unticked (job 200)', () => {
    const list = [item('open1'), item('done1', [], true), item('open2')];
    const out = C.indentItem(list, 'open2')!;
    expect(ids(out)).toBe('open1 done1(open2)');
    expect(C.findItem(out, 'done1')!.item.done).toBe(false);
  });

  it('never nests deeper than 6 levels', () => {
    // a → b → c → d → e → f is 6 levels (depths 0–5); g is its sibling at depth 0.
    const deep = [item('a', [item('b', [item('c', [item('d', [item('e', [item('f')])])])])]), item('g')];
    expect(C.indentItem(deep, 'g')).not.toBeNull(); // g at depth 1 is fine
    const six = [item('a', [item('b', [item('c', [item('d', [item('e', [item('f'), item('f2')])])])])])];
    expect(C.indentItem(six, 'f2')).toBeNull(); // would be depth 6
  });

  it('Shift+Tab moves an item out to just after its parent', () => {
    expect(ids(C.outdentItem(sample(), 'a1')!)).toBe('a(a2) a1 b c(c1)');
    expect(C.outdentItem(sample(), 'b')).toBeNull();
  });

  it('Backspace deletes an empty item and moves the cursor to the item above', () => {
    const list = [item('a'), { ...item('empty'), text: '' }, item('b')];
    expect(C.removeEmptyItem(list, 'empty')).toEqual({ items: [item('a'), item('b')], focus: 'a' });
  });

  it("Backspace keeps a list's last item and items with text", () => {
    expect(C.removeEmptyItem([{ ...item('only'), text: '' }], 'only')).toBeNull();
    expect(C.removeEmptyItem(sample(), 'b')).toBeNull();
  });

  it("Backspace keeps a list's last open item, so the cursor never lands on a hidden ticked one", () => {
    const list = [{ ...item('milk'), done: true }, { ...item('blank'), text: '' }];
    expect(C.removeEmptyItem(list, 'blank')).toBeNull();
  });

  it('Backspace in a blank item keeps its sub-items with text, moving them up a level', () => {
    const list = [item('a'), { ...item('p', [item('c1', [item('c1x')]), item('c2')]), text: '' }, item('q')];
    const out = C.removeEmptyItem(list, 'p')!;
    expect(ids(out.items)).toBe('a c1(c1x) c2 q');
    expect(out.items.find((i) => i.id === 'c1')!.text).toBe('c1');
    expect(out.focus).toBe('a');
  });

  it('Backspace in a blank first item with sub-items puts the cursor on the first kept sub-item', () => {
    const out = C.removeEmptyItem([{ ...item('p', [item('c')]), text: '' }], 'p')!;
    expect(ids(out.items)).toBe('c');
    expect(out.focus).toBe('c');
  });
});

describe('where the cursor goes after items are deleted (phone item bar)', () => {
  const after = (list: TodoItem[], gone: string[]) => C.deleteItems(list, gone, makeId);
  const order = (list: TodoItem[]) => C.flatIds(list);

  it('goes to the item above', () => {
    const list = [item('a'), item('b'), item('c')];
    expect(C.focusAfterRemoving(order(list), after(list, ['b']), ['b'])).toBe('a');
  });

  it('goes to the item below when the first item went', () => {
    const list = [item('a'), item('b')];
    expect(C.focusAfterRemoving(order(list), after(list, ['a']), ['a'])).toBe('b');
  });

  it('skips sub-items that went with their parent, landing on the item above the parent', () => {
    const list = [item('a'), item('b', [item('b1')]), item('c')];
    expect(C.focusAfterRemoving(order(list), after(list, ['b']), ['b'])).toBe('a');
  });

  it('goes to the blank item that replaces a list emptied by the delete', () => {
    const list = [item('a')];
    const next = after(list, ['a']);
    expect(C.focusAfterRemoving(order(list), next, ['a'])).toBe(next[0].id);
  });

  it('with several gone, goes above the first of them; only shown items count', () => {
    const list = [item('a'), item('b'), item('c'), item('d')];
    expect(C.focusAfterRemoving(order(list), after(list, ['b', 'c']), ['b', 'c'])).toBe('a');
    // Items not in `shown` (out of sight) are never landed in.
    const withDone = [item('a'), item('x', [], true)];
    expect(C.focusAfterRemoving(['a'], after(withDone, ['a']), ['a'])).toBeNull();
  });

  it('does nothing for an item that was not on screen, and only a blank new item is picked as the fallback', () => {
    const list = [item('a'), item('b')];
    expect(C.focusAfterRemoving(['a'], list, ['b'])).toBeNull();
    expect(C.focusAfterRemoving(['a'], [item('x')], ['a'])).toBeNull(); // an item with text that was not shown
  });

  it('when an item is gone after an undo, the same rule finds the item next to it', () => {
    const list = [item('a'), item('b')];
    expect(C.focusAfterRemoving(order(list), [item('a')], ['b'])).toBe('a');
  });
});

describe('deleting a blank item that has sub-items (owner rule)', () => {
  const blank = (id: string, children: TodoItem[], done = false) => ({ ...item(id, children, done), text: '  ' });

  it('trash on a blank item keeps its sub-items with text, one level up, in its place', () => {
    const list = [item('a'), blank('p', [item('c1'), item('c2', [item('c2x')])]), item('b')];
    expect(ids(C.deleteItems(list, ['p'], makeId))).toBe('a c1 c2(c2x) b');
  });

  it('a nested blank item hands its sub-items to its own parent', () => {
    const list = [item('top', [blank('p', [item('c')]), item('s')])];
    expect(ids(C.deleteItems(list, ['p'], makeId))).toBe('top(c s)');
  });

  it('sub-items keep their text and ticks', () => {
    const list = [blank('p', [item('c1', [], true), item('c2')])];
    const out = C.deleteItems(list, ['p'], makeId);
    expect(out.map((i) => [i.text, i.done])).toEqual([
      ['c1', true],
      ['c2', false],
    ]);
  });

  it('if nothing under a blank item has text, everything goes as before', () => {
    const list = [item('a'), blank('p', [blank('c', [blank('d', [])])])];
    expect(ids(C.deleteItems(list, ['p'], makeId))).toBe('a');
  });

  it('an item with text still deletes everything under it', () => {
    expect(ids(C.deleteItems(sample(), ['a'], makeId))).toBe('b c(c1)');
  });

  it('selected sub-items are deleted along with their blank parent', () => {
    const list = [blank('p', [item('c1'), item('c2')]), item('b')];
    expect(ids(C.deleteItems(list, ['p', 'c1'], makeId))).toBe('c2 b');
  });

  it('cutting removes the sub-items too (they were copied with the parent)', () => {
    const list = [blank('p', [item('c1')]), item('b')];
    expect(ids(C.deleteItems(list, ['p'], makeId, false))).toBe('b');
  });
});

describe('ticking and deleting', () => {
  it('ticking an item (with its sub-items) or a sub-item leaves it in place (job 200)', () => {
    const ticked = C.setItemsDone(sample(), ['a'], true, '2026-11-11');
    expect(ids(ticked)).toBe('a(a1 a2) b c(c1)');
    expect(C.findItem(ticked, 'a')!.item.done).toBe(true);
    const sub = C.setItemsDone(sample(), ['a1'], true, '2026-11-11');
    expect(ids(sub)).toBe('a(a1 a2) b c(c1)');
    expect(C.findItem(sub, 'a1')!.item.done).toBe(true);
  });

  it('unticking a ticked item leaves it in place too', () => {
    const out = C.setItemsDone(sample(), ['c'], false, '2026-11-11');
    expect(ids(out)).toBe('a(a1 a2) b c(c1)');
    expect(C.findItem(out, 'c')!.item.done).toBe(false);
  });

  it('trash deletes an item and everything under it', () => {
    expect(ids(C.deleteItems(sample(), ['a'], makeId))).toBe('b c(c1)');
  });

  it('a list that becomes empty gets one blank item', () => {
    const out = C.deleteItems(sample(), ['a', 'b', 'c'], makeId);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ text: '', done: false, children: [] });
  });
});

describe('copy and paste items', () => {
  it('copies exactly the selected items (a2 was not selected) and pastes fresh copies after the selection', () => {
    const copied = C.copyItems(sample(), ['a', 'a1', 'b']);
    expect(ids(copied)).toBe('a(a1) b');
    const fresh = C.freshCopies(copied, makeId);
    expect(C.flatIds(fresh).some((id) => ['a', 'a1', 'a2', 'b'].includes(id))).toBe(false);
    const out = C.pasteItemsAfter(sample(), 'b', fresh);
    expect(out.map((i) => i.text)).toEqual(['a', 'b', 'a', 'b', 'c']);
  });
});

describe('dragging items', () => {
  it('moves an item with its sub-items before, after or nested under another', () => {
    const { rest, moving } = C.extractItems(sample(), ['a']);
    expect(ids(C.insertItems(rest, { mode: 'after', targetId: 'b' }, moving)!)).toBe('b a(a1 a2) c(c1)');
    expect(ids(C.insertItems(rest, { mode: 'before', targetId: 'c' }, moving)!)).toBe('b a(a1 a2) c(c1)');
    expect(ids(C.insertItems(rest, { mode: 'nest', targetId: 'b' }, moving)!)).toBe('b(a(a1 a2)) c(c1)');
    expect(ids(C.insertItems(rest, { mode: 'append' }, moving)!)).toBe('b c(c1) a(a1 a2)');
  });

  it('refuses a drop that would go deeper than 6 levels', () => {
    const deep = [item('a', [item('b', [item('c', [item('d', [item('e')])])])])]; // e is at depth 4
    const tall = [item('t', [item('t1')])]; // 2 levels
    expect(C.insertItems(deep, { mode: 'nest', targetId: 'e' }, tall)).toBeNull();
    expect(C.insertItems(deep, { mode: 'after', targetId: 'e' }, tall)).not.toBeNull();
  });

  function twoLists(): Board {
    let b = B.createBoard();
    b = B.addCard(b, { ...(createCard('todo', 'L1') as TodoCard), color: 'rose', items: sample() }, { type: 'loose', x: 0, y: 0 });
    b = B.addCard(b, { ...(createCard('todo', 'L2') as TodoCard), items: [item('x')] }, { type: 'loose', x: 400, y: 0 });
    return b;
  }
  const itemsOf = (b: Board, id: string) => (b.cards[id] as TodoCard).items;

  it('moves items into another list', () => {
    const b = C.moveItems(twoLists(), 'L1', ['a', 'b'], { cardId: 'L2', drop: { mode: 'before', targetId: 'x' } });
    expect(ids(itemsOf(b, 'L2'))).toBe('a(a1 a2) b x');
    expect(ids(itemsOf(b, 'L1'))).toBe('c(c1)');
  });

  it('dropping on the board makes an untitled list in the source colour; an emptied source is gone', () => {
    const b = C.moveItems(twoLists(), 'L2', ['x'], { newList: { id: 'N', x: 800, y: 40 } });
    const list = b.cards.N as TodoCard;
    expect(list).toMatchObject({ title: '', x: 800, y: 40, color: 'mint' });
    expect(ids(list.items)).toBe('x');
    expect(b.cards.L2).toBeUndefined();
    expect(B.problems(b)).toEqual([]);

    const fromRose = C.moveItems(twoLists(), 'L1', ['b'], { newList: { id: 'R', x: 0, y: 400 } });
    expect(fromRose.cards.R.color).toBe('rose');
  });

  it('the new list takes the width of the loose list the items came from, not its height (owner request, job 203)', () => {
    let b = B.updateCard(twoLists(), 'L1', (c) => ({ ...c, w: 380, h: 500 }));
    b = C.moveItems(b, 'L1', ['b'], { newList: { id: 'N', x: 800, y: 40 } });
    expect(b.cards.N).toMatchObject({ w: 380, h: null });
    // A source at the default width gives a new list at the default width.
    const plain = C.moveItems(twoLists(), 'L1', ['b'], { newList: { id: 'N', x: 800, y: 40 } });
    expect(plain.cards.N.w).toBeNull();
  });

  it('a list inside a column has no width of its own, so the new list gets the default width', () => {
    let b = B.addColumn(twoLists(), { id: 'K', title: '', x: 0, y: 300, w: 300, h: null, color: null, collapsed: false, cardIds: [] });
    b = B.moveCard(B.updateCard(b, 'L1', (c) => ({ ...c, w: 380 })), 'L1', { type: 'column', columnId: 'K', index: 0 });
    b = C.moveItems(b, 'L1', ['b'], { newList: { id: 'N', x: 800, y: 40 } });
    expect(b.cards.N.w).toBeNull();
  });

  it('a new list dropped at the end of a column keeps no width of its own (the column sets it)', () => {
    let b = B.addColumn(twoLists(), { id: 'K', title: '', x: 0, y: 300, w: 300, h: null, color: null, collapsed: false, cardIds: [] });
    b = B.updateCard(b, 'L1', (c) => ({ ...c, w: 380 }));
    b = C.moveItems(b, 'L1', ['b'], { newList: { id: 'N', x: 0, y: 0, columnId: 'K' } });
    expect(b.cards.N.w).toBeNull();
  });

  it('items dropped onto an existing list leave that list\'s width alone', () => {
    let b = B.updateCard(twoLists(), 'L1', (c) => ({ ...c, w: 380 }));
    b = C.moveItems(b, 'L1', ['b'], { cardId: 'L2', drop: { mode: 'append' } });
    expect(b.cards.L2.w).toBeNull();
  });

  it('reorders within the same list', () => {
    const b = C.moveItems(twoLists(), 'L1', ['b'], { cardId: 'L1', drop: { mode: 'nest', targetId: 'a2' } });
    expect(ids(itemsOf(b, 'L1'))).toBe('a(a1 a2(b)) c(c1)');
  });

});

describe('pouring lists into each other (owner requests, 2026-10-06)', () => {
  /*
    L1 (rose, titled "Trip"):  a (a1, a2), b, c ticked (c1)
    L2:                        x, y ticked
  */
  function lists(): Board {
    let b = B.createBoard();
    b = B.addCard(b, { ...(createCard('todo', 'L1') as TodoCard), title: 'Trip', color: 'rose', items: sample() }, { type: 'loose', x: 0, y: 0 });
    b = B.addCard(b, { ...(createCard('todo', 'L2') as TodoCard), items: [item('x'), item('y', [], true)] }, { type: 'loose', x: 400, y: 0 });
    return b;
  }
  const itemsOf = (b: Board, id: string) => (b.cards[id] as TodoCard).items;
  const shown = (b: Board, id: string) => C.flatIds(itemsOf(b, id));
  const column = (collapsed: boolean) => ({ id: 'K', title: '', x: 800, y: 0, w: 300, h: null, color: null, collapsed, cardIds: [] });

  describe('a whole list dropped onto another', () => {
    it('pours every item in, keeping order, nesting and ticks; the dragged list is gone', () => {
      const b = C.pourList(lists(), 'L1', 'L2');
      expect(b.cards.L1).toBeUndefined();
      expect(b.order).not.toContain('L1');
      // Every item goes to the end, ticked ones in their place among them (job 200).
      expect(shown(b, 'L2')).toEqual(['x', 'y', 'a', 'a1', 'a2', 'b', 'c', 'c1']);
      expect(ids(itemsOf(b, 'L2'))).toBe('x y a(a1 a2) b c(c1)');
      expect(C.findItem(itemsOf(b, 'L2'), 'c')!.item.done).toBe(true);
      expect(B.problems(b)).toEqual([]);
    });

    it("drops the dragged list's title and its blank items", () => {
      let b = lists();
      b = C.editItems(b, 'L1', (items) => [...items, { id: 'blank', text: '  ', done: false, children: [] }]);
      b = C.pourList(b, 'L1', 'L2');
      expect(C.findItem(itemsOf(b, 'L2'), 'blank')).toBeNull();
      expect(JSON.stringify(b)).not.toContain('Trip');
    });

    it('a list in a column leaves the column', () => {
      let b = lists();
      b = B.addColumn(b, column(false));
      b = B.moveCard(b, 'L1', { type: 'column', columnId: 'K', index: 0 });
      b = C.pourList(b, 'L1', 'L2');
      expect(b.columns.K.cardIds).toEqual([]);
      expect(B.problems(b)).toEqual([]);
    });

    it('nothing happens onto itself, or when either card is not a checklist (the Completed card is never consumed)', () => {
      let b = lists();
      b = B.addCard(b, { id: 'N', kind: 'note', text: 'hi', color: 'butter', collapsed: false, x: 0, y: 400, w: null, h: null }, { type: 'loose', x: 0, y: 400 });
      b = B.addCard(b, { id: 'D', kind: 'completed', color: 'stone', collapsed: false, x: 0, y: 800, w: null, h: null, groups: [] }, { type: 'loose', x: 0, y: 800 });
      expect(C.pourList(b, 'L1', 'L1')).toBe(b);
      expect(C.pourList(b, 'N', 'L2')).toBe(b);
      expect(C.pourList(b, 'L1', 'N')).toBe(b);
      expect(C.pourList(b, 'D', 'L2')).toBe(b);
      expect(C.pourList(b, 'L1', 'D')).toBe(b);
      expect(C.pourList(b, 'L1', 'gone')).toBe(b);
    });
  });

  describe('moving the last items out of a list', () => {
    it('into another list: the emptied list is gone, title or not', () => {
      const b = C.moveItems(lists(), 'L1', ['a', 'b', 'c'], { cardId: 'L2', drop: { mode: 'append' } });
      expect(b.cards.L1).toBeUndefined();
      expect(b.order).not.toContain('L1');
      expect(shown(b, 'L2')).toEqual(['x', 'y', 'a', 'a1', 'a2', 'b', 'c', 'c1']);
      expect(B.problems(b)).toEqual([]);
    });

    it('onto the board as a new list: the emptied list is gone', () => {
      const b = C.moveItems(lists(), 'L2', ['x', 'y'], { newList: { id: 'N', x: 0, y: 600 } });
      expect(b.cards.L2).toBeUndefined();
      expect(ids(itemsOf(b, 'N'))).toBe('x y');
      expect(B.problems(b)).toEqual([]);
    });

    it('a list with items left (open or ticked) stays; moving within one list never removes it', () => {
      const kept = C.moveItems(lists(), 'L1', ['a', 'b'], { cardId: 'L2', drop: { mode: 'append' } });
      expect(ids(itemsOf(kept, 'L1'))).toBe('c(c1)');
      const same = C.moveItems(lists(), 'L2', ['y'], { cardId: 'L2', drop: { mode: 'nest', targetId: 'x' } });
      expect(ids(itemsOf(same, 'L2'))).toBe('x(y)');
    });

    it('a list in a column leaves the column when emptied', () => {
      let b = lists();
      b = B.addColumn(b, column(false));
      b = B.moveCard(b, 'L2', { type: 'column', columnId: 'K', index: 0 });
      b = C.moveItems(b, 'L2', ['x', 'y'], { cardId: 'L1', drop: { mode: 'append' } });
      expect(b.columns.K.cardIds).toEqual([]);
      expect(B.problems(b)).toEqual([]);
    });
  });

  it('items dropped on a collapsed column make a new list at the end of that column, which opens', () => {
    let b = lists();
    b = B.addColumn(b, column(false));
    b = B.moveCard(b, 'L2', { type: 'column', columnId: 'K', index: 0 });
    b = B.updateColumn(b, 'K', { collapsed: true });
    b = C.moveItems(b, 'L1', ['b'], { newList: { id: 'N', x: 0, y: 0, columnId: 'K' } });
    expect(b.columns.K.cardIds).toEqual(['L2', 'N']);
    expect(b.columns.K.collapsed).toBe(false);
    expect(b.order).not.toContain('N');
    expect(ids(itemsOf(b, 'N'))).toBe('b');
    expect(B.problems(b)).toEqual([]);
  });

  it('items dropped on a column that is gone (deleted on another device meanwhile) stay where they were', () => {
    const b = lists();
    expect(C.moveItems(b, 'L2', ['x', 'y'], { newList: { id: 'N', x: 0, y: 0, columnId: 'gone' } })).toBe(b);
  });
});

describe('several selected items with Tab / Shift+Tab (owner request)', () => {
  it('Tab moves every selected item in one level together, keeping their order', () => {
    const items = [item('a'), item('b', [item('b1')]), item('c'), item('d')];
    expect(ids(C.indentItems(items, ['b', 'b1', 'c'])!)).toBe('a(b(b1) c) d');
  });

  it('Shift+Tab moves them all out one level, keeping their order', () => {
    const items = [item('a', [item('x'), item('y'), item('z')])];
    expect(ids(C.outdentItems(items, ['x', 'y'])!)).toBe('a(z) x y');
  });

  it('one that cannot move stays, and the rest still move (e.g. starting from the first item)', () => {
    expect(ids(C.indentItems([item('a'), item('b'), item('c'), item('d')], ['a', 'b', 'c'])!)).toBe('a(b c) d');
    expect(ids(C.outdentItems([item('a', [item('x')]), item('b')], ['x', 'b'])!)).toBe('a x b');
  });

  it('does nothing when none of them can move', () => {
    expect(C.indentItems([item('a'), item('b')], ['a'])).toBeNull();
    expect(C.outdentItems([item('a'), item('b')], ['a', 'b'])).toBeNull();
  });
});

describe('Delete at the end of an item (owner request)', () => {
  const t = (id: string, text: string, children: TodoItem[] = [], done = false): TodoItem => ({ id, text, done, children });

  it('pulls the next item up into this one, cursor at the join', () => {
    const r = C.mergeNextItem([t('a', 'Buy '), t('b', 'milk'), t('c', 'eggs')], 'a')!;
    expect(r.items.map((i) => i.text)).toEqual(['Buy milk', 'eggs']);
    expect(r.caret).toBe(4);
  });

  it("the next item's sub-items move up one level into its place", () => {
    const r = C.mergeNextItem([t('a', 'A'), t('b', 'B', [t('b1', 'B1')]), t('c', 'C')], 'a')!;
    expect(ids(r.items)).toBe('a b1 c');
    expect(r.items[0].text).toBe('AB');
  });

  it('pulls up a first sub-item too (the item shown right below)', () => {
    const r = C.mergeNextItem([t('a', 'A', [t('a1', 'one', [t('a11', 'deep')]), t('a2', 'two')])], 'a')!;
    expect(ids(r.items)).toBe('a(a11 a2)');
    expect(r.items[0].text).toBe('Aone');
  });

  it('does nothing at the end of the list; joins a ticked item below like any other (job 200)', () => {
    expect(C.mergeNextItem([t('a', 'A'), t('b', 'B')], 'b')).toBeNull();
    expect(C.mergeNextItem([t('a', 'A'), t('d', 'D', [], true)], 'a')!.items.map((i) => i.text)).toEqual(['AD']);
    expect(C.mergeNextItem([t('a', 'A'), t('d', 'D', [], true), t('e', 'E', [], true)], 'd')!.items.map((i) => i.text)).toEqual(['A', 'DE']);
  });
});

describe('Backspace at the start of an item (the mirror of Delete at the end)', () => {
  const t = (id: string, text: string, children: TodoItem[] = [], done = false): TodoItem => ({ id, text, done, children });

  it('joins this item onto the end of the item shown above, keeping that one; cursor at the join', () => {
    const r = C.mergePrevItem([t('a', 'Buy '), t('b', 'milk'), t('c', 'eggs')], 'b')!;
    expect(r.items.map((i) => i.text)).toEqual(['Buy milk', 'eggs']);
    expect(ids(r.items)).toBe('a c');
    expect(r.focus).toBe('a');
    expect(r.caret).toBe(4);
  });

  it("this item's sub-items move up one level into its place", () => {
    const r = C.mergePrevItem([t('a', 'A'), t('b', 'B', [t('b1', 'B1')]), t('c', 'C')], 'b')!;
    expect(ids(r.items)).toBe('a b1 c');
    expect(r.items[0].text).toBe('AB');
  });

  it('a first sub-item joins onto its parent (the item shown above it)', () => {
    const r = C.mergePrevItem([t('a', 'A', [t('a1', 'one', [t('a11', 'deep')]), t('a2', 'two')])], 'a1')!;
    expect(ids(r.items)).toBe('a(a11 a2)');
    expect(r.items[0].text).toBe('Aone');
    expect(r.focus).toBe('a');
  });

  it('an item after a sub-item joins onto that sub-item (the item shown above, not the parent)', () => {
    const r = C.mergePrevItem([t('a', 'A', [t('a1', 'one')]), t('b', 'B')], 'b')!;
    expect(ids(r.items)).toBe('a(a1)');
    expect(r.items[0].children[0].text).toBe('oneB');
    expect(r.focus).toBe('a1');
  });

  it('skips sub-items hidden under a folded item: joins onto the folded item', () => {
    const items: TodoItem[] = [{ ...t('a', 'A', [t('a1', 'x'), t('a2', 'y')]), folded: true }, t('b', 'B')];
    const r = C.mergePrevItem(items, 'b')!;
    expect(r.focus).toBe('a');
    expect(r.items[0].text).toBe('AB');
    expect(ids(r.items)).toBe('a(a1 a2)');
  });

  it('does nothing on the first item of a list', () => {
    expect(C.mergePrevItem([t('a', 'A'), t('b', 'B')], 'a')).toBeNull();
  });

  it('ticked items join like any other: ticked only when both were (job 200)', () => {
    expect(C.mergePrevItem([t('a', 'A'), t('b', 'B', [], true)], 'b')!.items).toEqual([t('a', 'AB')]);
    expect(C.mergePrevItem([t('a', 'A', [], true), t('b', 'B')], 'b')!.items).toEqual([t('a', 'AB')]);
    expect(C.mergePrevItem([t('a', 'A', [], true), t('b', 'B', [], true)], 'b')!.items).toEqual([t('a', 'AB', [], true)]);
  });
});

describe('sub-items all ticked tick their item (owner request)', () => {
  const t = (id: string, done = false, children: TodoItem[] = []): TodoItem => ({ id, text: id, done, children });
  const doneIds = (items: TodoItem[]): string[] => items.flatMap((i) => [...(i.done ? [i.id] : []), ...doneIds(i.children)]);

  it('ticking the last open sub-item ticks the item (and upwards), which stays in place', () => {
    const items = [t('a', false, [t('a1', true), t('a2', false, [t('x', true), t('y')])]), t('b')];
    const out = C.setItemsDone(items, ['y'], true, '2026-11-11');
    expect(doneIds(out)).toEqual(['a', 'a1', 'a2', 'x', 'y']);
    expect(out.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('stops where an item still has open sub-items', () => {
    const out = C.setItemsDone([t('a', false, [t('a1'), t('a2')])], ['a1'], true, '2026-11-11');
    expect(doneIds(out)).toEqual(['a1']);
  });

  it('unticking a sub-item unticks the items it is in', () => {
    const out = C.setItemsDone([t('a', true, [t('a1', true, [t('z', true)])])], ['z'], false, '2026-11-11');
    expect(doneIds(out)).toEqual([]);
  });
});

describe('copying and cutting exactly what is highlighted (owner request)', () => {
  const t = (text: string, children: TodoItem[] = []): TodoItem => ({ id: text, text, done: false, children });
  /*
    Pack
      shoes
      coat
        scarf
    Leave
  */
  const list = () => [t('Pack', [t('shoes'), t('coat', [t('scarf')])]), t('Leave')];

  it('copies only the selected sub-items, not the whole sub-list', () => {
    expect(ids(C.copyItems(list(), ['Pack', 'shoes']))).toBe('Pack(shoes)');
    expect(ids(C.copyItems(list(), ['scarf', 'Leave']))).toBe('scarf Leave');
  });

  it('sub-items copied without their parent keep their levels relative to the least-indented one', () => {
    // p(q2 q3(r3)) s: q2 (level 1) and r3 (level 2, under q3, which is not copied) keep one level between them.
    const l = [t('p', [t('q2'), t('q3', [t('r3')])]), t('s')];
    expect(ids(C.copyItems(l, ['q2', 'r3']))).toBe('q2(r3)');
    expect(ids(C.copyItems(l, ['q2', 'r3', 's']))).toBe('q2(r3) s');
    // a level gap closes to one level; a first item deeper than the rest cannot nest under nothing
    const deep = [t('a', [t('b', [t('c', [t('d')])]), t('e')])];
    expect(ids(C.copyItems(deep, ['e']))).toBe('e');
    expect(ids(C.copyItems([t('x', [t('y', [t('z')]), t('w')]), t('v')], ['z', 'w', 'v']))).toBe('z w v');
    expect(ids(C.copyItems([t('x', [t('y')]), t('v', [t('u', [t('k')])])], ['y', 'k']))).toBe('y(k)');
  });

  it('as text: one per line in the order shown, indented relative to the least-indented one', () => {
    expect(C.selectionAsText(list(), ['Pack', 'shoes'])).toBe('Pack\n  shoes');
    expect(C.selectionAsText(list(), ['coat', 'scarf', 'Leave'])).toBe('  coat\n    scarf\nLeave');
    expect(C.selectionAsText(list(), ['shoes', 'coat'])).toBe('shoes\ncoat');
  });

  it('cut removes exactly the selected items; unselected sub-items stay, moving up', () => {
    expect(ids(C.removeExactly(list(), ['Pack', 'shoes']))).toBe('coat(scarf) Leave');
    expect(ids(C.removeExactly(list(), ['coat']))).toBe('Pack(shoes scarf) Leave');
    expect(C.removeExactly([t('a')], ['a'], makeId)).toHaveLength(1); // never empties the list
  });
});

describe('pasting items never goes past 6 levels', () => {
  it('pastes after the nearest item higher up that leaves room', () => {
    // a > b > c > d > e > f: f is on the sixth level.
    const deep = [item('a', [item('b', [item('c', [item('d', [item('e', [item('f')])])])])])];
    const out = C.pasteItemsAfter(deep, 'f', [item('x', [item('y')])]);
    expect(C.findItem(out, 'x')?.depth).toBe(4);
    expect(C.findItem(out, 'y')?.depth).toBe(5);
    expect(ids(out)).toBe('a(b(c(d(e(f) x(y)))))');
  });
});

describe('an emptied list', () => {
  it('gets one blank item to type in', () => {
    expect(C.refill([], makeId)).toMatchObject([{ text: '', done: false, children: [] }]);
    const kept = [item('a')];
    expect(C.refill(kept, makeId)).toBe(kept);
  });
});

describe('dropping dragged items on a row', () => {
  // a(a1 a2) b c(c1): x is how far right of the row's left edge the pointer is, in board pixels.
  const at = (x: number, lowerHalf: boolean) => ({ xInRow: x, lowerHalf });
  const dragging = (ids: string[], height = 0) => ({ ids, height });

  it('top half: before the row; bottom half: after it', () => {
    expect(C.dropOnRow(sample(), 'b', at(10, false), dragging(['x']))).toEqual({ drop: { mode: 'before', targetId: 'b' }, markId: 'b', markMode: 'before' });
    expect(C.dropOnRow(sample(), 'b', at(10, true), dragging(['x']))).toEqual({ drop: { mode: 'after', targetId: 'b' }, markId: 'b', markMode: 'after' });
  });

  it('bottom half, far enough right: nested under the row', () => {
    const nestFrom = C.NEST_ZONE;
    expect(C.dropOnRow(sample(), 'b', at(nestFrom + 1, true), dragging(['x']))).toEqual({ drop: { mode: 'nest', targetId: 'b' }, markId: 'b', markMode: 'nest' });
    // a1 is one level in, so its nest zone starts one indent further right.
    expect(C.dropOnRow(sample(), 'a1', at(nestFrom + 1, true), dragging(['x']))?.drop.mode).toBe('after');
    expect(C.dropOnRow(sample(), 'a1', at(C.ITEM_INDENT + nestFrom + 1, true), dragging(['x']))?.drop.mode).toBe('nest');
  });

  it('uses the drawn indent of a row cut short in a narrow list', () => {
    // a1 would start its nest zone at 32 + 56 = 88; drawn at 10 it starts at 66.
    expect(C.dropOnRow(sample(), 'a1', { xInRow: 70, lowerHalf: true, indent: 10 }, dragging(['x']))?.drop.mode).toBe('nest');
    expect(C.dropOnRow(sample(), 'a1', { xInRow: 70, lowerHalf: true }, dragging(['x']))?.drop.mode).toBe('after');
  });

  it('each level of sub-items is indented 32px', () => {
    expect(C.ITEM_INDENT).toBe(32);
  });

  it('after an item with sub-items, the mark shows under its last sub-item', () => {
    expect(C.dropOnRow(sample(), 'a', at(10, true), dragging(['x']))).toEqual({ drop: { mode: 'after', targetId: 'a' }, markId: 'a2', markMode: 'after' });
  });

  it('never onto the dragged items themselves, or past 6 levels', () => {
    expect(C.dropOnRow(sample(), 'b', at(10, true), dragging(['b']))).toBeNull();
    expect(C.dropOnRow(sample(), 'a1', at(10, true), dragging(['x'], 5))).toBeNull();
    // Too deep to nest, but fine next to it.
    expect(C.dropOnRow(sample(), 'b', at(500, true), dragging(['x'], 5))?.drop.mode).toBe('after');
  });
});

describe('Enter, like a text editor (owner request)', () => {
  const texts = (items: TodoItem[]): string => items.map((i) => (i.children.length ? `${i.text}(${texts(i.children)})` : i.text)).join(' ');
  const list = () => [item('milk'), item('fruit', [item('apples')]), item('bread')];
  const blank = item('n');

  it('at the end: a new item directly below (as the first sub-item when it has sub-items)', () => {
    const r1 = C.enterItem(list(), 'milk', 4, 4, { ...blank, text: '' })!;
    expect(texts(r1.items)).toBe('milk  fruit(apples) bread');
    expect(r1).toMatchObject({ focus: 'n', offset: 0 });
    const r2 = C.enterItem(list(), 'fruit', 5, 5, { ...blank, text: '' })!;
    expect(ids(r2.items)).toBe('milk fruit(n apples) bread');
  });

  it('in the middle: the rest of the text moves to a new item directly below', () => {
    const r = C.enterItem([item('Buy milk and bread')], 'Buy milk and bread', 8, 8, { ...blank, text: '' })!;
    expect(r.items.map((i) => i.text)).toEqual(['Buy milk', 'and bread']);
    expect(r).toMatchObject({ focus: 'n', offset: 0 });
    // Split just after a space: the space is dropped from the first half instead.
    const r2 = C.enterItem([item('Buy milk and bread')], 'Buy milk and bread', 9, 9, { ...blank, text: '' })!;
    expect(r2.items.map((i) => i.text)).toEqual(['Buy milk', 'and bread']);
  });

  it('in the middle of an item with sub-items: the rest becomes its first sub-item; the sub-items stay', () => {
    const r = C.enterItem([item('fruit and veg', [item('apples')])], 'fruit and veg', 5, 5, { ...blank, text: '' })!;
    expect(texts(r.items)).toBe('fruit(and veg apples)');
  });

  it('at the start of an item with text: a new blank item right above; the cursor stays with the text', () => {
    const r = C.enterItem(list(), 'bread', 0, 0, { ...blank, text: '' })!;
    expect(texts(r.items)).toBe('milk fruit(apples)  bread');
    expect(r).toMatchObject({ focus: 'bread', offset: 0 });
  });

  it('with text selected, the selection is replaced by the split', () => {
    const r = C.enterItem([item('Buy milk and bread')], 'Buy milk and bread', 3, 8, { ...blank, text: '' })!;
    expect(r.items.map((i) => i.text)).toEqual(['Buy', 'and bread']);
  });

  it('a ticked item split in two keeps both halves ticked; a new blank item is never ticked', () => {
    const done = [item('a b', [], true)];
    expect(C.enterItem(done, 'a b', 1, 1, { ...blank, text: '' })!.items.map((i) => i.done)).toEqual([true, true]);
    expect(C.enterItem(done, 'a b', 3, 3, { ...blank, text: '' })!.items.map((i) => i.done)).toEqual([true, false]);
  });
});

describe('Ctrl+Shift+Up / Down: moving an item past its neighbour', () => {
  it('swaps with the item above or below at the same level, taking its sub-items', () => {
    expect(ids(C.moveItemBy(sample(), 'b', -1)!)).toBe('b a(a1 a2) c(c1)');
    expect(ids(C.moveItemBy(sample(), 'a', 1)!)).toBe('b a(a1 a2) c(c1)');
    expect(ids(C.moveItemBy(sample(), 'a2', -1)!)).toBe('a(a2 a1) b c(c1)');
  });

  it('does nothing at the top or bottom of its level', () => {
    expect(C.moveItemBy(sample(), 'a', -1)).toBeNull();
    expect(C.moveItemBy(sample(), 'a2', 1)).toBeNull();
  });

  it('moves past ticked items like any other (job 200: they stay in place)', () => {
    expect(ids(C.moveItemBy(sample(), 'b', 1)!)).toBe('a(a1 a2) c(c1) b');
    expect(ids(C.moveItemBy(sample(), 'c', -1)!)).toBe('a(a1 a2) c(c1) b');
    const mixed = [item('x'), item('d', [], true), item('y')];
    expect(ids(C.moveItemBy(mixed, 'x', 1)!)).toBe('d x y');
  });
});

describe('canMoveItem: whether the hover arrows can move an item (owner request, 2026-10-18)', () => {
  it('is true exactly when moveItemBy would move it', () => {
    const mixed = [item('x'), item('d', [], true), item('y')];
    for (const items of [sample(), mixed]) {
      const all = [...items, ...items.flatMap((i) => i.children)];
      for (const { id } of all) for (const dir of [-1, 1] as const) expect(C.canMoveItem(items, id, dir)).toBe(C.moveItemBy(items, id, dir) !== null);
    }
  });
  it('is false for an id that is not there', () => {
    expect(C.canMoveItem(sample(), 'nope', 1)).toBe(false);
  });
});

describe('pasting items into the item the cursor is in (owner request 2026-10-31)', () => {
  const t = (text: string, children: TodoItem[] = [], done = false, style?: TodoItem['style']): TodoItem => ({ id: text, text, done, children, ...(style ? { style } : {}) });

  it('goes right after that item, at its level, keeping levels, ticks and formatting', () => {
    const pasted = [t('p', [t('p1', [], true, { bold: true })], false, { font: 'serif' }), t('q', [], true)];
    const out = C.pasteItemsInto([t('a', [t('a1')]), t('b')], 'a1', pasted);
    expect(ids(out)).toBe('a(a1 p(p1) q) b');
    expect(C.findItem(out, 'p1')!.item).toMatchObject({ done: true, style: { bold: true } });
    expect(C.findItem(out, 'p')!.item.style).toEqual({ font: 'serif' });
    expect(C.findItem(out, 'q')!.item.done).toBe(true);
  });

  it('replaces the item when it is blank with nothing under it', () => {
    expect(ids(C.pasteItemsInto([t('a'), t(''), t('b')], '', [t('p'), t('q')]))).toBe('a p q b');
    expect(ids(C.pasteItemsInto([t('a'), t(' ')], ' ', [t('p')]))).toBe('a p');
  });

  it('keeps a blank item that has sub-items, and never goes past the deepest level', () => {
    expect(ids(C.pasteItemsInto([t('', [t('c')])], '', [t('p')]))).toBe('(c) p');
    const deep = [t('a', [t('b', [t('c', [t('d', [t('e', [t('f')])])])])])];
    const out = C.pasteItemsInto(deep, 'f', [t('x', [t('y')])]);
    expect(C.findItem(out, 'y')!.depth).toBe(5);
  });
});

describe('done count (owner request 2026-11-03: "3 of 5 done")', () => {
  const blank = (id: string, done = false): TodoItem => ({ id, text: '', done, children: [] });

  it('counts every item at every level: ticked over all', () => {
    // sample(): a, a1, a2, b, c (done), c1 -> six items, one ticked
    expect(C.doneCount(sample())).toEqual({ done: 1, total: 6 });
    expect(C.doneCount([item('x', [item('y', [item('z', [], true)], true)], true), item('w')])).toEqual({ done: 3, total: 4 });
  });

  it('an empty list counts nothing', () => {
    expect(C.doneCount([])).toEqual({ done: 0, total: 0 });
  });

  it('a blank open item is not counted, so the blank item waiting at the end of a list does not hold back "all done"', () => {
    expect(C.doneCount([item('a', [], true), item('b', [], true), blank('end')])).toEqual({ done: 2, total: 2 });
    expect(C.doneCount([blank('only')])).toEqual({ done: 0, total: 0 });
    expect(C.doneCount([{ id: 'sp', text: '   ', done: false, children: [] }])).toEqual({ done: 0, total: 0 });
  });

  it('a ticked blank item is counted, as Clean up moves it like any other ticked item', () => {
    expect(C.doneCount([item('a', [], true), blank('t', true)])).toEqual({ done: 2, total: 2 });
  });

  it('a blank parent is not counted but the items under it are', () => {
    expect(C.doneCount([{ id: 'p', text: '', done: false, children: [item('k', [], true), item('l')] }])).toEqual({ done: 1, total: 2 });
  });

  it("a parent's own count covers all its descendants, not itself", () => {
    const trip = item('trip', [item('t1', [item('t1a', [], true)], true), item('t2'), item('t3')], true);
    expect(C.doneCount(trip.children)).toEqual({ done: 2, total: 4 });
  });

  it('does not change what it is given', () => {
    const items = sample();
    const before = JSON.stringify(items);
    C.doneCount(items);
    expect(JSON.stringify(items)).toBe(before);
  });
});

describe('the day an item was ticked (job saved-estimate-doneon)', () => {
  const day = (items: TodoItem[], id: string) => C.findItem(items, id)!.item.doneOn;
  const TODAY = '2026-11-11';

  it('ticking an item stamps it with today; unticking clears the day', () => {
    const ticked = C.setItemsDone(sample(), ['b'], true, TODAY);
    expect(day(ticked, 'b')).toBe(TODAY);
    const unticked = C.setItemsDone(ticked, ['b'], false, '2026-11-12');
    expect(C.findItem(unticked, 'b')!.item).toEqual(item('b'));
  });

  it('ticking the last open sub-item ticks its parent with today too', () => {
    const one = C.setItemsDone(sample(), ['a1'], true, '2026-11-10');
    const both = C.setItemsDone(one, ['a2'], true, TODAY);
    expect([day(both, 'a1'), day(both, 'a2'), day(both, 'a')]).toEqual(['2026-11-10', TODAY, TODAY]);
  });

  it('an item already ticked keeps the day it was ticked on', () => {
    const before = C.setItemsDone(sample(), ['b'], true, '2026-11-01');
    const again = C.setItemsDone(before, ['b', 'a1'], true, TODAY);
    expect(day(again, 'b')).toBe('2026-11-01');
    expect(day(again, 'a1')).toBe(TODAY);
  });

  it('an item ticked before days were saved stays ticked with no day', () => {
    const again = C.setItemsDone(sample(), ['c'], true, TODAY);
    expect(day(again, 'c')).toBeUndefined();
  });

  it('unticking a sub-item clears the day of the items it unticks above it', () => {
    const all = C.setItemsDone(sample(), ['a1', 'a2'], true, TODAY);
    expect(day(all, 'a')).toBe(TODAY);
    const out = C.setItemsDone(all, ['a1'], false, TODAY);
    expect(C.findItem(out, 'a')!.item.done).toBe(false);
    expect('doneOn' in C.findItem(out, 'a')!.item).toBe(false);
  });

  it('an item unticked because an open item went under it loses its day too', () => {
    const ticked = C.setItemsDone([item('p', [item('q')])], ['q'], true, TODAY);
    expect(day(ticked, 'p')).toBe(TODAY);
    const pasted = C.pasteItemsAfter(ticked, 'q', [item('new')]);
    expect(C.findItem(pasted, 'p')!.item.done).toBe(false);
    expect('doneOn' in C.findItem(pasted, 'p')!.item).toBe(false);
  });

  it('joining an open item onto a ticked one unticks it and clears its day', () => {
    const ticked = C.setItemsDone([item('x'), item('y')], ['x'], true, TODAY);
    const joined = C.mergeNextItem(ticked, 'x')!.items;
    expect(joined[0].done).toBe(false);
    expect('doneOn' in joined[0]).toBe(false);
  });

  it('Enter at the start then Backspace gives the item back its estimate (the blank above takes it)', () => {
    const ticked = C.setItemsDone([{ ...item('x'), text: 'Write report', estimate: 60 }], ['x'], true, TODAY);
    const split = C.enterItem(ticked, 'x', 0, 0, { ...item('n'), text: '' })!.items;
    expect(split.map((it) => it.id)).toEqual(['n', 'x']);
    const back = C.mergePrevItem(split, 'x')!.items;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: 'n', text: 'Write report', estimate: 60 });
  });

  it('joining two items keeps the upper estimate when both have one', () => {
    const joined = C.mergeNextItem([{ ...item('x'), estimate: 15 }, { ...item('y'), estimate: 45 }], 'x')!.items;
    expect(joined[0].estimate).toBe(15);
  });

  it('a parent ticked again because its open sub-item was removed gets no day, even a stale one', () => {
    const stale: TodoItem[] = [{ ...item('p', [{ ...item('q'), done: true }, { ...item('blank'), text: '' }]), doneOn: '2026-01-01' }, item('other')];
    const out = C.removeEmptyItem(stale, 'blank')!.items;
    expect(C.findItem(out, 'p')!.item.done).toBe(true);
    expect('doneOn' in C.findItem(out, 'p')!.item).toBe(false);
  });

  it('splitting a ticked item with Enter: both halves keep its day; the estimate stays on the first half', () => {
    const ticked = C.setItemsDone([{ ...item('x'), text: 'one two', estimate: 30 }], ['x'], true, TODAY);
    const split = C.enterItem(ticked, 'x', 4, 4, item('n'))!.items;
    expect(split[0]).toMatchObject({ text: 'one', done: true, doneOn: TODAY, estimate: 30 });
    expect(split[1]).toMatchObject({ text: 'two', done: true, doneOn: TODAY });
    expect('estimate' in split[1]).toBe(false);
  });
});

describe('a nested fold saved on a one-sub-item parent moved to the top level (weekly review 2026-11-29)', () => {
  // top-level parents with 1 sub-item can fold, nested ones need 2, so the saved fold would suddenly hide the sub-item.
  const nestedFolded = (): TodoItem[] => [item('a', [{ ...item('p', [item('p1')]), folded: true }, item('q')])];

  it('Shift+Tab drops the fold when the item reaches the top level with one sub-item', () => {
    const out = C.outdentItem(nestedFolded(), 'p')!;
    expect(out[1].id).toBe('p');
    expect(C.isFolded(out[1], 0)).toBe(false);
    expect('folded' in out[1]).toBe(false);
    expect(C.shownIds(out)).toContain('p1');
  });

  it('Shift+Tab with several selected does the same', () => {
    const out = C.outdentItems(nestedFolded(), ['p'])!;
    expect('folded' in out.find((i) => i.id === 'p')!).toBe(false);
  });

  it('keeps the fold when it has 2 or more sub-items, and when it stays nested', () => {
    const two: TodoItem[] = [item('a', [{ ...item('p', [item('p1'), item('p2')]), folded: true }])];
    expect(C.outdentItem(two, 'p')![1].folded).toBe(true);
    const deeper: TodoItem[] = [item('a', [item('m', [{ ...item('p', [item('p1')]), folded: true }])])];
    expect(C.outdentItem(deeper, 'p')![0].children[1].folded).toBe(true);
  });

  it('a top-level one-sub-item fold that was always top level is kept when it moves', () => {
    const top: TodoItem[] = [{ ...item('p', [item('p1')]), folded: true }, item('b')];
    const b = B.addCard(B.createBoard(), { ...(createCard('todo', 'L1') as TodoCard), items: top }, { type: 'loose', x: 0, y: 0 });
    const out = C.moveItems(b, 'L1', ['p'], { cardId: 'L1', drop: { mode: 'after', targetId: 'b' } });
    expect((out.cards.L1 as TodoCard).items[1].folded).toBe(true);
  });

  it('dragging it out to the top level, or to a new list, drops the fold', () => {
    let b = B.addCard(B.createBoard(), { ...(createCard('todo', 'L1') as TodoCard), items: nestedFolded() }, { type: 'loose', x: 0, y: 0 });
    const out = C.moveItems(b, 'L1', ['p'], { cardId: 'L1', drop: { mode: 'after', targetId: 'a' } });
    expect('folded' in (out.cards.L1 as TodoCard).items[1]).toBe(false);
    b = C.moveItems(b, 'L1', ['p'], { newList: { id: 'N', x: 800, y: 40 } });
    expect('folded' in (b.cards.N as TodoCard).items[0]).toBe(false);
  });
});

describe('children promoted to the top level lose a fold their one sub-item cannot carry (weekly review 2026-11-29)', () => {
  const stale = (id: string, kid: string): TodoItem => ({ ...item(id, [item(kid)]), folded: true });

  it('deleting a blank top-level item whose sub-items move up', () => {
    const blank: TodoItem = { ...item('x', [stale('p', 'p1')]), text: '' };
    // p has text, so it is promoted with x gone; an open item is needed so the delete is allowed
    const out = C.removeEmptyItem([item('a'), blank], 'x')!;
    const p = out.items.find((i) => i.id === 'p')!;
    expect(p.folded).toBeUndefined();
    expect(C.shownIds(out.items)).toContain('p1');
  });

  it('Delete at the end of an item pulling up a top-level item whose sub-items move up', () => {
    const out = C.mergeNextItem([item('a'), item('b', [stale('p', 'p1')])], 'a')!;
    const p = out.items.find((i) => i.id === 'p')!;
    expect(p.folded).toBeUndefined();
    expect(C.shownIds(out.items)).toContain('p1');
  });

  it('a sub-item list that stays nested keeps its saved fold', () => {
    const out = C.mergeNextItem([item('a', [item('b', [stale('p', 'p1')])])], 'a')!;
    expect(out.items[0].children[0].folded).toBe(true);
  });
});

describe('ticking a whole group (Ctrl+Shift+Enter, job 386)', () => {
  const TODAY = '2026-12-05';
  /*
    a
      a1
        a1x
      a2
    b
  */
  const tree = () => [item('a', [item('a1', [item('a1x')]), item('a2')]), item('b')];
  const doneIds = (items: TodoItem[]) => C.flatIds(items).filter((id) => C.findItem(items, id)!.item.done);

  it('the group is the top-level item and everything under it, whichever item in it is asked about', () => {
    for (const id of ['a', 'a1', 'a1x', 'a2']) expect(C.groupIds(tree(), id)).toEqual(['a', 'a1', 'a1x', 'a2']);
    expect(C.groupIds(tree(), 'b')).toEqual(['b']);
    expect(C.groupIds(tree(), 'nope')).toBeNull();
  });

  it('ticks the whole group, at every depth, from a sub-item, and leaves other groups alone', () => {
    const out = C.toggleGroupDone(tree(), 'a1x', TODAY)!;
    expect(doneIds(out)).toEqual(['a', 'a1', 'a1x', 'a2']);
    expect(C.findItem(out, 'a2')!.item.doneOn).toBe(TODAY);
    expect(C.findItem(out, 'b')!.item.done).toBe(false);
    expect(ids(out)).toBe(ids(tree())); // nothing moves
  });

  it('ticks the whole group from the top-level item too', () => {
    expect(doneIds(C.toggleGroupDone(tree(), 'a', TODAY)!)).toEqual(['a', 'a1', 'a1x', 'a2']);
  });

  it('with some of the group ticked already, it ticks the rest and keeps their days', () => {
    const some = C.setItemsDone(tree(), ['a2'], true, '2026-12-01');
    const out = C.toggleGroupDone(some, 'a1', TODAY)!;
    expect(doneIds(out)).toEqual(['a', 'a1', 'a1x', 'a2']);
    expect(C.findItem(out, 'a2')!.item.doneOn).toBe('2026-12-01');
    expect(C.findItem(out, 'a1')!.item.doneOn).toBe(TODAY);
  });

  it('with the whole group ticked, it unticks them all and drops their days', () => {
    const all = C.toggleGroupDone(tree(), 'a1x', TODAY)!;
    const out = C.toggleGroupDone(all, 'a2', TODAY)!;
    expect(doneIds(out)).toEqual([]);
    expect(JSON.stringify(out)).toBe(JSON.stringify(tree()));
  });

  it('on an item with no parent and no sub-items it ticks and unticks just that item', () => {
    const on = C.toggleGroupDone(tree(), 'b', TODAY)!;
    expect(doneIds(on)).toEqual(['b']);
    expect(doneIds(C.toggleGroupDone(on, 'b', TODAY)!)).toEqual([]);
  });

  it('ticks sub-items hidden in a fold, and does not change what it is given', () => {
    const folded = tree();
    folded[0].folded = true;
    const before = JSON.stringify(folded);
    expect(doneIds(C.toggleGroupDone(folded, 'a', TODAY)!)).toEqual(['a', 'a1', 'a1x', 'a2']);
    expect(JSON.stringify(folded)).toBe(before);
  });

  it('gives null for an item that is not there', () => {
    expect(C.toggleGroupDone(tree(), 'nope', TODAY)).toBeNull();
  });
});
