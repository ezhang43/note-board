import { describe, expect, it } from 'vitest';
import { addCard, addColumn, createBoard } from './board';
import { createBoardCard, createCard, createColumn } from './cards';
import { insideBoards, movedBlocks, putBlocks, unchangedBlocks } from './moveToBoard';
import type { Board, Card, NoteCard, TodoCard } from './types';

// Moving cards and containers to another board (owner request, 2027-01-02): what goes, where it lands, and
// what Undo may take back from the other board.

const none = () => undefined;
const blank = (name = 'B'): Board => ({ ...createBoard(), name });
const note = (id: string, text = id): NoteCard => ({ ...(createCard('note') as NoteCard), id, text });
const list = (id: string, items: string[]): TodoCard => ({
  ...(createCard('todo') as TodoCard),
  id,
  title: id,
  items: items.map((t) => ({ id: t, text: t, done: false, children: [] })),
});
const loose = (b: Board, card: Card, x: number, y: number) => addCard(b, card, { type: 'loose', x, y });
/** A container with these cards in it, at x, y. */
const box = (b: Board, id: string, x: number, y: number, cards: Card[]) =>
  cards.reduce((n, c, index) => addCard(n, c, { type: 'column', columnId: id, index }), addColumn(b, { ...createColumn(id), title: id, x, y }));

describe('movedBlocks', () => {
  it('keeps a card as it is (its id too, so its comments stay with it), to the left of everything there and level with its top', () => {
    const from = loose(blank('A'), { ...note('n1', 'hello'), titleColor: 'sky', w: 300, estimate: 30 } as NoteCard, 500, 700);
    const to = loose(loose(blank(), note('x1'), 100, 60), note('x2'), 400, 40);
    const m = movedBlocks(from, ['n1'], to, none);
    expect(m.order).toEqual(['n1']);
    expect(m.cards.n1).toEqual({ ...from.cards.n1, x: 100 - 20 - 300, y: 40 });
  });

  it('starts near the top left of an empty board', () => {
    const m = movedBlocks(loose(blank('A'), note('n1'), 500, 700), ['n1'], blank(), none);
    expect(m.cards.n1).toMatchObject({ x: 40, y: 40 });
  });

  it('keeps several blocks arranged as they were, and stacks cards that come out of a container', () => {
    let from = loose(loose(blank('A'), note('n1'), 0, 0), note('n2'), 300, 100);
    from = box(from, 'c1', 900, 0, [note('k1'), note('k2'), note('k3')]);
    const m = movedBlocks(from, ['n1', 'n2', 'k1', 'k2'], blank(), (id) => (id === 'k1' ? 80 : undefined));
    expect(m.cards.n2.x - m.cards.n1.x).toBe(300);
    expect(m.cards.n2.y - m.cards.n1.y).toBe(100);
    expect(m.cards.k1).toMatchObject({ x: m.cards.n2.x + 260, y: m.cards.n1.y });
    expect(m.cards.k2).toMatchObject({ x: m.cards.k1.x, y: m.cards.k1.y + 100 });
    expect(m.cards.k3).toBeUndefined();
  });

  it('takes a container with its cards, once each, but never its board\'s Completed record', () => {
    const done = { ...createCard('note'), id: 'done', kind: 'completed', groups: [] } as unknown as Card;
    const from = box(blank('A'), 'c1', 0, 0, [note('k1'), done, note('k2')]);
    const m = movedBlocks(from, ['c1', 'k1'], blank(), none);
    expect(m.order).toEqual(['c1']);
    expect(m.columns.c1.cardIds).toEqual(['k1', 'k2']);
    expect(Object.keys(m.cards).sort()).toEqual(['k1', 'k2']);
  });

  it('lands on the grid only when that board snaps', () => {
    const from = loose(blank('A'), note('n1'), 3, 7);
    const there = loose({ ...blank(), snap: false }, note('x'), 107, 33);
    expect(movedBlocks(from, ['n1'], there, none).cards.n1).toMatchObject({ x: 107 - 20 - 240, y: 33 });
    const snapped = movedBlocks(from, ['n1'], { ...there, snap: true }, none).cards.n1;
    expect([snapped.x % 20, snapped.y % 20].map(Math.abs)).toEqual([0, 0]);
  });

  it('gets new ids when that board already has one of them, a checklist item\'s included, so both stay', () => {
    const from = loose(loose(blank('A'), note('n1', 'mine'), 0, 0), list('t1', ['i1', 'i2']), 0, 300);
    const to = loose(loose(blank(), note('n1', 'theirs'), 0, 0), list('t9', ['i2']), 0, 300);
    const m = movedBlocks(from, ['n1', 't1'], to, none);
    const ids = [...Object.keys(m.cards), ...Object.values(m.cards).flatMap((c) => (c.kind === 'todo' ? c.items.map((i) => i.id) : []))];
    expect(ids.filter((id) => ['n1', 't9', 'i2'].includes(id))).toEqual([]);
    const next = putBlocks(to, m);
    expect(Object.values(next.cards).map((c) => (c.kind === 'note' ? c.text : c.kind === 'todo' ? c.title : ''))).toEqual(['theirs', 't9', 'mine', 't1']);
  });
});

describe('putBlocks', () => {
  it('adds the blocks loose, in front', () => {
    const to = loose(blank(), note('x'), 0, 0);
    const next = putBlocks(to, movedBlocks(box(blank('A'), 'c1', 0, 0, [note('k1')]), ['c1'], to, none));
    expect(next.order).toEqual(['x', 'c1']);
    expect(next.columns.c1.cardIds).toEqual(['k1']);
    expect(next.cards.k1).toBeDefined();
    expect(to.order).toEqual(['x']);
  });

  it('an older step of the board that still has the block gets it once, and nothing else in it is lost', () => {
    // An undo step from when c1 was here, with another card (k9) in it.
    const old = box(loose(blank(), note('n1', 'old words'), 0, 0), 'c1', 400, 0, [note('k1'), note('k9')]);
    const from = loose(box(blank('A'), 'c1', 0, 0, [note('k1', 'new words')]), note('n1', 'new words'), 400, 0);
    const next = putBlocks(old, movedBlocks(from, ['c1', 'n1'], blank(), none));
    expect(next.order).toEqual(['c1', 'n1']);
    expect(next.columns.c1.cardIds).toEqual(['k1', 'k9']);
    expect((next.cards.n1 as NoteCard).text).toBe('new words');
    expect((next.cards.k1 as NoteCard).text).toBe('new words');
  });
});

describe('unchangedBlocks', () => {
  const to = blank();
  const from = loose(box(blank('A'), 'c1', 0, 0, [note('k1')]), note('n1'), 400, 0);
  const m = movedBlocks(from, ['c1', 'n1'], to, none);
  const there = putBlocks(to, m);

  it('is every block still there as it came, wherever it was moved to on that board', () => {
    expect(unchangedBlocks(there, m).sort()).toEqual(['c1', 'n1']);
    expect(unchangedBlocks({ ...there, cards: { ...there.cards, n1: { ...there.cards.n1, x: 5, y: 9 } } }, m).sort()).toEqual(['c1', 'n1']);
  });

  it('leaves out what was changed or deleted there since (a container: any card in it too)', () => {
    expect(unchangedBlocks({ ...there, cards: { ...there.cards, n1: note('n1', 'edited') } }, m)).toEqual(['c1']);
    expect(unchangedBlocks({ ...there, cards: { ...there.cards, k1: note('k1', 'edited') } }, m)).toEqual(['n1']);
    expect(unchangedBlocks({ ...there, columns: { c1: { ...there.columns.c1, cardIds: [] } } }, m)).toEqual(['n1']);
    expect(unchangedBlocks(to, m)).toEqual([]);
  });
});

describe('insideBoards', () => {
  it('finds a board itself and the boards inside it, also round a loop', () => {
    const link = (b: Board, to: string) => loose(b, createBoardCard(to, `card-${to}`), 0, 0);
    const ws = { home: 'h', boards: { h: link(blank(), 'a'), a: link(blank(), 'b'), b: link(blank(), 'a'), c: blank() } };
    expect([...insideBoards(ws, ['a'])].sort()).toEqual(['a', 'b']);
    expect([...insideBoards(ws, [])]).toEqual([]);
  });
});
