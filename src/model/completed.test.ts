import { describe, expect, it } from 'vitest';
import * as B from './board';
import { createCard, createColumn } from './cards';
import { editItems } from './checklist';
import { copyBlocks } from './clipboard';
import { cleanUp, completedCardOf, dayKey, dayLabel, deleteTicked, hasTickedItems, mergeCompleted, tickedCount, restoreEntry } from './completed';
import { parseBoard, serializeBoard } from './persist';
import type { Board, CompletedCard, TodoCard, TodoItem } from './types';

const it_ = (id: string, done = false, children: TodoItem[] = []): TodoItem => ({ id, text: id, done, children });
const list = (id: string, title: string, items: TodoItem[]): TodoCard => ({ ...(createCard('todo', id) as TodoCard), title, items });
const outline = (items: TodoItem[]): string => items.map((i) => `${i.done ? '+' : ''}${i.id}${i.children.length ? `(${outline(i.children)})` : ''}`).join(' ');

let n = 0;
const makeId = (p: string) => `${p}${++n}`;
const here = { type: 'loose', x: 500, y: 0 } as const;

/** "Groceries" (loose): bread, +milk, fruit(apples, +pears(+seeds)). "Chores" in a column: +sweep, dust. */
function board(): Board {
  let b = B.createBoard();
  b = B.addCard(b, list('g', 'Groceries', [it_('bread'), it_('milk', true), it_('fruit', false, [it_('apples'), it_('pears', true, [it_('seeds', true)])])]), {
    type: 'loose',
    x: 0,
    y: 0,
  });
  b = B.addColumn(b, { ...createColumn('col'), x: 0, y: 400 });
  b = B.addCard(b, list('c', 'Chores', [it_('sweep', true), it_('dust')]), { type: 'column', columnId: 'col', index: 0 });
  return b;
}
const items = (b: Board, id: string) => (b.cards[id] as TodoCard).items;
const done = (b: Board) => completedCardOf(b)!;
const entryIds = (c: CompletedCard) => c.groups.map((g) => `${g.date}: ${g.entries.map((e) => outline([e.item])).join(', ')}`);

describe('Clean up', () => {
  it('moves every ticked item (top level and sub-items, with what is under them) into a new Completed card', () => {
    const r = cleanUp(board(), '2026-10-02', here, makeId);
    expect(r.count).toBe(3);
    expect(outline(items(r.board, 'g'))).toBe('bread fruit(apples)');
    expect(outline(items(r.board, 'c'))).toBe('dust');
    expect(entryIds(done(r.board))).toEqual(['2026-10-02: +milk, +pears(+seeds), +sweep']);
    expect(done(r.board)).toMatchObject({ x: 500, y: 0 });
    expect(r.board.order).toContain(r.cardId);
    expect(B.problems(r.board)).toEqual([]);
  });

  it('remembers where each item came from', () => {
    const entries = done(cleanUp(board(), '2026-10-02', here, makeId).board).groups[0].entries;
    expect(entries.map((e) => [e.fromCardId, e.fromTitle, e.fromParentId])).toEqual([
      ['g', 'Groceries', null],
      ['g', 'Groceries', 'fruit'],
      ['c', 'Chores', null],
    ]);
  });

  it('adds to the same day, and puts a new day on top', () => {
    let b = cleanUp(board(), '2026-10-01', here, makeId).board;
    b = C_tick(b, 'g', 'bread');
    b = cleanUp(b, '2026-10-01', here, makeId).board;
    b = C_tick(b, 'c', 'dust');
    b = cleanUp(b, '2026-10-03', here, makeId).board;
    expect(entryIds(done(b))).toEqual(['2026-10-03: +dust', '2026-10-01: +milk, +pears(+seeds), +sweep, +bread']);
    expect(Object.values(b.cards).filter((c) => c.kind === 'completed')).toHaveLength(1);
  });

  it('a list left empty gets one blank item', () => {
    let b = B.addCard(B.createBoard(), list('x', 'X', [it_('only', true)]), { type: 'loose', x: 0, y: 0 });
    b = cleanUp(b, '2026-10-02', here, makeId).board;
    expect(items(b, 'x')).toHaveLength(1);
    expect(items(b, 'x')[0]).toMatchObject({ text: '', done: false });
  });

  it('can clean up one list only (its own Clean up button), leaving other lists as they are', () => {
    const r = cleanUp(board(), '2026-10-02', here, makeId, 'g');
    expect(r.count).toBe(2);
    expect(outline(items(r.board, 'g'))).toBe('bread fruit(apples)');
    expect(outline(items(r.board, 'c'))).toBe('+sweep dust');
    expect(entryIds(done(r.board))).toEqual(['2026-10-02: +milk, +pears(+seeds)']);
    // Nothing ticked in that list: nothing happens, even when other lists have ticked items.
    const b = r.board;
    expect(cleanUp(b, '2026-10-02', here, makeId, 'g')).toMatchObject({ board: b, count: 0 });
  });

  it('does nothing when nothing is ticked', () => {
    const b = B.addCard(B.createBoard(), list('x', 'X', [it_('a')]), { type: 'loose', x: 0, y: 0 });
    expect(hasTickedItems(b)).toBe(false);
    expect(cleanUp(b, '2026-10-02', here, makeId)).toMatchObject({ board: b, count: 0 });
    expect(hasTickedItems(board())).toBe(true);
  });
});

// Ticking an item's own box leaves its sub-items as they are, so an open one can sit under a ticked one.
describe('Clean up never takes an item that is not ticked (owner request, 2026-12-26)', () => {
  const one = (...l: TodoItem[]) => B.addCard(B.createBoard(), list('x', 'Trip', l), { type: 'loose', x: 0, y: 0 });
  const clean = (b: Board) => cleanUp(b, '2026-12-26', here, makeId);

  it('the one open sub-item stays, under its parent, which keeps its tick; the ticked ones around it go', () => {
    const r = clean(one(it_('trip', true, [it_('pack', true), it_('hotel'), it_('tickets', true)]), it_('milk', true)));
    expect(outline(items(r.board, 'x'))).toBe('+trip(hotel)');
    expect(entryIds(done(r.board))).toEqual(['2026-12-26: +pack, +tickets, +milk']);
    expect(done(r.board).groups[0].entries.map((e) => e.fromParentId)).toEqual(['trip', 'trip', null]);
    expect(r.count).toBe(3);
  });

  it('at any depth: every item above the open one stays', () => {
    const r = clean(one(it_('a', true, [it_('b', true, [it_('c', true), it_('d')]), it_('e', true, [it_('f', true)])])));
    expect(outline(items(r.board, 'x'))).toBe('+a(+b(d))');
    expect(entryIds(done(r.board))).toEqual(['2026-12-26: +c, +e(+f)']);
  });

  it('then there is nothing left for it to do, until the open one is ticked: then they go together', () => {
    const b = clean(one(it_('trip', true, [it_('pack', true), it_('hotel')]))).board;
    expect(hasTickedItems(b)).toBe(false);
    expect(clean(b)).toMatchObject({ board: b, count: 0 });
    const last = C_tick(b, 'x', 'hotel');
    expect(hasTickedItems(last)).toBe(true);
    const after = clean(last).board;
    expect(entryIds(done(after))).toEqual(['2026-12-26: +pack, +trip(+hotel)']);
    expect(items(after, 'x').map((i) => i.text)).toEqual(['']);
  });

  it('a sub-item sent back goes under its parent again, which is unticked', () => {
    const b = clean(one(it_('trip', true, [it_('pack', true), it_('hotel')]))).board;
    expect(outline(items(restoreEntry(b, 'pack', here, makeId).board, 'x'))).toBe('trip(hotel pack)');
  });

  it('an open sub-item with no words holds nothing back, as in the done counts; one with words under it does', () => {
    const blank = (children: TodoItem[] = []): TodoItem => ({ ...it_('blank', false, children), text: ' ' });
    expect(entryIds(done(clean(one(it_('trip', true, [it_('pack', true), blank()]))).board))).toEqual(['2026-12-26: +trip(+pack blank)']);
    expect(outline(items(clean(one(it_('trip', true, [blank([it_('hotel')])]), it_('milk', true))).board, 'x'))).toBe('+trip(blank(hotel))');
  });
});

/** Tick one item in a list. */
function C_tick(b: Board, cardId: string, itemId: string): Board {
  const flip = (items: TodoItem[]): TodoItem[] =>
    items.map((i) => (i.id === itemId ? { ...i, done: !i.done } : { ...i, children: flip(i.children) }));
  return editItems(b, cardId, flip);
}

describe('unticking in the Completed card', () => {
  const cleaned = () => cleanUp(board(), '2026-10-02', here, makeId).board;

  it('sends a top-level item back, unticked, to the end of its list', () => {
    const r = restoreEntry(cleaned(), 'milk', here, makeId);
    expect(r.cardId).toBe('g');
    expect(outline(items(r.board, 'g'))).toBe('bread fruit(apples) milk');
    expect(entryIds(done(r.board))).toEqual(['2026-10-02: +pears(+seeds), +sweep']);
  });

  it('sends a sub-item back under the item it was in', () => {
    const r = restoreEntry(cleaned(), 'pears', here, makeId);
    expect(outline(items(r.board, 'g'))).toBe('bread fruit(apples pears(+seeds))');
  });

  it('goes to the end of the list when the item it was in is gone', () => {
    let b = cleaned();
    b = B.updateCard(b, 'g', (c) => ({ ...(c as TodoCard), items: [it_('bread')] }));
    b = restoreEntry(b, 'pears', here, makeId).board;
    expect(outline(items(b, 'g'))).toBe('bread pears(+seeds)');
  });

  it('makes a new list with the old title when its list is gone', () => {
    let b = B.deleteCard(cleaned(), 'g');
    const r = restoreEntry(b, 'milk', here, makeId);
    b = r.board;
    expect(r.cardId).not.toBe('g');
    expect(b.cards[r.cardId!]).toMatchObject({ kind: 'todo', title: 'Groceries', x: 500, y: 0 });
    expect(outline(items(b, r.cardId!))).toBe('milk');
  });

  it('with its list gone, goes to the end of the list it is told to go into (the Checklist panel’s), making none', () => {
    const b = B.deleteCard(cleaned(), 'g');
    const r = restoreEntry(b, 'pears', here, makeId, 'c');
    expect(r.cardId).toBe('c');
    expect(Object.values(r.board.cards).filter((c) => c.kind === 'todo')).toHaveLength(1);
    expect(outline(items(r.board, 'c'))).toBe('dust pears(+seeds)');
    // Told a list that isn't one: a new list, as before.
    expect(restoreEntry(b, 'pears', here, makeId, 'nope').cardId).not.toBe('c');
  });

  it('removes a day once its last item has gone back', () => {
    let b = cleaned();
    for (const id of ['milk', 'pears', 'sweep']) b = restoreEntry(b, id, here, makeId).board;
    expect(done(b).groups).toEqual([]);
    expect(done(b)).toBeDefined(); // the card itself stays
  });
});

describe('the Completed card is never deleted or copied', () => {
  it('ignores delete, and survives deleting its column (left loose where the column was)', () => {
    let b = cleanUp(board(), '2026-10-02', here, makeId).board;
    const id = done(b).id;
    expect(B.deleteCard(b, id)).toBe(b);
    expect(B.deleteBlocks(b, [id, 'g']).cards[id]).toBeDefined();
    b = B.moveCard(b, id, { type: 'column', columnId: 'col', index: 1 });
    b = B.deleteColumn(b, 'col');
    expect(b.cards[id]).toMatchObject({ x: 0, y: 400 });
    expect(b.cards.c).toBeUndefined();
    expect(B.problems(b)).toEqual([]);
  });

  it('is left out of copies', () => {
    let b = cleanUp(board(), '2026-10-02', here, makeId).board;
    const id = done(b).id;
    expect(copyBlocks(b, [id])).toEqual([]);
    b = B.moveCard(b, id, { type: 'column', columnId: 'col', index: 1 });
    const [col] = copyBlocks(b, ['col']);
    expect(col.kind === 'column' && col.cards.map((c) => c.id)).toEqual(['c']);
  });

  it('is saved and loaded', () => {
    const b = cleanUp(board(), '2026-10-02', here, makeId).board;
    expect(parseBoard(serializeBoard(b))).toEqual(b);
  });
});

describe('days', () => {
  it('formats the day of a date', () => {
    expect(dayKey(new Date(2026, 9, 2, 23, 59))).toBe('2026-10-02');
    expect(dayLabel('2026-10-02')).toBe('2 Oct 2026');
  });
});

describe('unticking in the Completed card never leaves an open item under a ticked one', () => {
  it('unticks the item it goes back under', () => {
    let b = cleanUp(board(), '2026-10-02', here, makeId).board; // pears (under fruit) went to Completed
    b = B.updateCard(b, 'g', (c) => ({ ...(c as TodoCard), items: (c as TodoCard).items.map((i) => (i.id === 'fruit' ? { ...i, done: true } : i)) }));
    const r = restoreEntry(b, 'pears', here, makeId);
    expect(outline(items(r.board, 'g'))).toBe('bread fruit(apples pears(+seeds))');
  });
});

// Delete completed items (owner request, 2026-10-06): Ctrl+Shift+Backspace deletes every ticked
// item on the open board (job 200).
describe('Delete completed items: every ticked item (job 200)', () => {
  /** board() plus "Done" (loose): +a(b, +c), +d, e(+f). To delete: c, d and f; the open b keeps a (owner request, 2026-12-26). */
  function withDone(): Board {
    return B.addCard(board(), list('d', 'Done', [it_('a', true, [it_('b'), it_('c', true)]), it_('d', true), it_('e', false, [it_('f', true)])]), {
      type: 'loose',
      x: 0,
      y: 800,
    });
  }

  it('counts every ticked item at any level, with what is under it (job 200)', () => {
    // milk, pears, seeds, sweep, c, d, f.
    expect(tickedCount(withDone())).toBe(7);
    expect(tickedCount(B.createBoard())).toBe(0);
  });

  it('removes every ticked item, with its sub-items, and leaves open items as they are, with what they are under', () => {
    const b = deleteTicked(withDone(), makeId);
    expect(outline(items(b, 'g'))).toBe('bread fruit(apples)');
    expect(outline(items(b, 'c'))).toBe('dust');
    expect(outline(items(b, 'd'))).toBe('+a(b) e');
    expect(tickedCount(b)).toBe(0);
    expect(B.problems(b)).toEqual([]);
  });

  it('gives a list left empty one blank item', () => {
    let b = B.addCard(B.createBoard(), list('x', 'All done', [it_('p', true), it_('q', true)]), here);
    b = deleteTicked(b, () => 'blank');
    expect(items(b, 'x')).toEqual([{ id: 'blank', text: '', done: false, children: [] }]);
  });

  it('leaves the Completed card, notes and every other card alone', () => {
    let b = cleanUp(withDone(), '2026-10-02', here, makeId).board;
    b = C_tick(b, 'd', 'e');
    b = B.addCard(b, createCard('note', 'n'), here);
    const after = deleteTicked(b, makeId);
    expect(completedCardOf(after)).toBe(completedCardOf(b));
    expect(after.cards.n).toBe(b.cards.n);
    expect(after.cards.g).toBe(b.cards.g);
    expect(outline(items(after, 'd'))).toBe('+a(b)');
  });

  it('returns the same board when nothing is ticked', () => {
    const b = B.addCard(B.createBoard(), list('x', 'Open', [it_('p', false, [it_('q')])]), here);
    expect(deleteTicked(b, makeId)).toBe(b);
  });
});

describe('the Completed panel with the Main checklist mixed in (owner, 2026-11-13)', () => {
  const entry = (id: string) => ({ item: it_(id, true), fromCardId: 'x', fromTitle: 'List', fromParentId: null });
  const record = (id: string, groups: [string, string[]][]): CompletedCard => ({
    id,
    kind: 'completed',
    color: 'stone',
    collapsed: false,
    x: 0,
    y: 0,
    w: null,
    h: null,
    groups: groups.map(([date, ids]) => ({ date, entries: ids.map(entry) })),
  });
  const shown = (days: ReturnType<typeof mergeCompleted>) =>
    days.map((d) => `${d.date}: ${d.rows.map((r) => (r.checklist ? `c:${r.entry.item.id}` : r.entry.item.id)).join(', ')}`);

  it('shows the board’s days and the checklist’s under the same dates, newest first, the board’s items first in a day', () => {
    const own = record('k1', [
      ['2026-11-12', ['b2']],
      ['2026-11-10', ['b1']],
    ]);
    const list = record('k9', [
      ['2026-11-13', ['c3']],
      ['2026-11-12', ['c2']],
      ['2026-11-01', ['c1']],
    ]);
    expect(shown(mergeCompleted(own, list))).toEqual(['2026-11-13: c:c3', '2026-11-12: b2, c:c2', '2026-11-10: b1', '2026-11-01: c:c1']);
    // Each row knows the record it is in, so an untick goes back to the right board.
    const rows = mergeCompleted(own, list).flatMap((d) => d.rows);
    expect(rows.filter((r) => r.checklist).map((r) => r.cardId)).toEqual(['k9', 'k9', 'k9']);
    expect(rows.filter((r) => !r.checklist).map((r) => r.cardId)).toEqual(['k1', 'k1']);
  });

  it('with only one of the two records, shows that one as it is', () => {
    const own = record('k1', [['2026-11-12', ['b1', 'b2']]]);
    expect(shown(mergeCompleted(own, null))).toEqual(['2026-11-12: b1, b2']);
    expect(shown(mergeCompleted(null, own))).toEqual(['2026-11-12: c:b1, c:b2']);
    expect(mergeCompleted(null, null)).toEqual([]);
  });
});
