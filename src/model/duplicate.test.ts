import { describe, expect, it } from 'vitest';
import { addCard, addColumn, createBoard, problems } from './board';
import { createBoardCard, createCard, createColumn } from './cards';
import { copyFacts, duplicateBoards } from './duplicate';
import { collectTodaySummary } from './journalSummary';
import { readWorkspace, serializeWorkspace, type Workspace } from './workspace';
import type { Board, Card, CompletedCard, NoteCard, TodoCard, TodoItem } from './types';

// Duplicating a whole board (owner request, 2027-01-02): a separate copy with fresh ids throughout, the
// boards inside it copied too, and every item unticked when asked.

const item = (id: string, over: Partial<TodoItem> = {}): TodoItem => ({ id, text: id, done: false, children: [], ...over });
const list = (id: string, items: TodoItem[]): TodoCard => ({ ...(createCard('todo', id) as TodoCard), title: id, items });
const note = (id: string, text: string): NoteCard => ({ ...(createCard('note', id) as NoteCard), text });
const loose = (b: Board, c: Card, x = 0) => addCard(b, c, { type: 'loose', x, y: 0 });
const ids = () => {
  let n = 0;
  return (prefix: string) => `${prefix}_new${++n}`;
};
/** Every id used on a board: cards, columns, items and scenes. */
const idsOn = (b: Board): string[] => {
  const items = (all: TodoItem[]): string[] => all.flatMap((i) => [i.id, ...items(i.children)]);
  return [...Object.keys(b.cards), ...Object.keys(b.columns), ...Object.values(b.cards).flatMap((c) => (c.kind === 'todo' ? items(c.items) : [])), ...(b.scenes ?? []).map((s) => s.id)];
};
const todos = (b: Board) => Object.values(b.cards).filter((c): c is TodoCard => c.kind === 'todo');

/** Home > Trip (a note, a list in a container, a saved view) > Packing > Shoes. */
function trip(): Workspace {
  let t: Board = { ...createBoard(), name: 'Trip', snap: true, scenes: [{ id: 'sc1', name: 'Top', x: 1, y: 2, zoom: 1 }] };
  t = loose(t, note('n1', 'Passport'));
  t = addColumn(t, { ...createColumn('col1'), title: 'Days', x: 400 });
  t = addCard(t, list('l1', [item('a', { done: true, doneOn: '2026-12-30', children: [item('a1', { done: true, doneOn: '2026-12-30', note: 'by noon' })] }), item('b', { wontDo: true }), item('c')]), { type: 'column', columnId: 'col1', index: 0 });
  t = loose(t, createBoardCard('packing', 'bc1'), 800);
  const packing = loose({ ...loose({ ...createBoard(), name: 'Packing' }, list('l2', [item('socks', { done: true })])) }, createBoardCard('shoes', 'bc2'), 400);
  const shoes = loose({ ...createBoard(), name: 'Shoes' }, note('n2', 'Boots'));
  const home = loose({ ...createBoard(), name: 'Home' }, createBoardCard('trip', 'bc0'));
  return { home: 'home', boards: { home, trip: t, packing, shoes } };
}

describe('duplicateBoards', () => {
  it('copies the board with everything on it, named “… copy”, with fresh ids throughout', () => {
    const ws = trip();
    const before = structuredClone(ws);
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    const copy = made.boards[made.id];
    expect(ws).toEqual(before); // the original is untouched
    expect(ws.boards[made.id]).toBeUndefined();
    expect(copy.name).toBe('Trip copy');
    expect(copy.snap).toBe(true);
    expect(problems(copy)).toEqual([]);
    expect(copy.order).toHaveLength(ws.boards.trip.order.length);
    const col = Object.values(copy.columns)[0];
    expect(col).toMatchObject({ title: 'Days', x: 400 });
    expect(col.cardIds).toHaveLength(1);
    expect(copy.cards[col.cardIds[0]]).toMatchObject({ kind: 'todo', title: 'l1' });
    expect(copy.scenes).toMatchObject([{ name: 'Top', x: 1, y: 2, zoom: 1 }]);
    const old = new Set(Object.values(ws.boards).flatMap(idsOn));
    for (const b of Object.values(made.boards)) for (const id of idsOn(b)) expect(old.has(id)).toBe(false);
  });

  it('keeps ticks with their day, Won’t do and notes', () => {
    const made = duplicateBoards(trip(), 'trip', false, ids())!;
    const [a, b, c] = todos(made.boards[made.id])[0].items;
    expect(a).toMatchObject({ text: 'a', done: true, doneOn: '2026-12-30', children: [{ text: 'a1', done: true, doneOn: '2026-12-30', note: 'by noon' }] });
    expect(b.wontDo).toBe(true);
    expect(c.done).toBe(false);
  });

  it('the Journal’s summary of a day lists a finished item once, and an older one not at all once the copy is cleaned up (code review)', () => {
    const ws = trip();
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    const all: Workspace = { ...ws, boards: { ...ws.boards, ...made.boards } };
    expect(collectTodaySummary(all, [], '2026-12-30', null).completed).toEqual(['a', 'a1']);
    // Clean up on the copy two days later: the item goes into a group dated that day.
    const copy = made.boards[made.id];
    const cleaned: CompletedCard = { ...(createCard('note', 'done') as unknown as CompletedCard), kind: 'completed', groups: [{ date: '2027-01-01', entries: [{ item: todos(copy)[0].items[0], fromCardId: 'x', fromTitle: '', fromParentId: null }] }] };
    all.boards[made.id] = loose(copy, cleaned, 1600);
    expect(collectTodaySummary(all, [], '2027-01-01', null).completed).toEqual([]);
  });

  it('unticks every item at every level on every copied board when asked, Won’t do ones too', () => {
    const made = duplicateBoards(trip(), 'trip', true, ids())!;
    const all = (items: TodoItem[]): TodoItem[] => items.flatMap((i) => [i, ...all(i.children)]);
    const items = Object.values(made.boards).flatMap((b) => todos(b).flatMap((t) => all(t.items)));
    expect(items.map((i) => i.text)).toEqual(expect.arrayContaining(['a', 'a1', 'b', 'c', 'socks']));
    for (const i of items) {
      expect(i.done).toBe(false);
      expect(i).not.toHaveProperty('wontDo');
      expect(i).not.toHaveProperty('doneOn');
    }
    expect(items.find((i) => i.text === 'a1')!.note).toBe('by noon');
  });

  it('copies the boards inside it, however deep, and the copy’s cards open those copies', () => {
    const ws = trip();
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    expect(Object.values(made.boards).map((b) => b.name)).toEqual(['Trip copy', 'Packing', 'Shoes']);
    const opens = (b: Board) => Object.values(b.cards).flatMap((c) => (c.kind === 'board' ? [c.boardId] : []));
    const [packing] = opens(made.boards[made.id]);
    expect(made.boards[packing].name).toBe('Packing');
    const [shoes] = opens(made.boards[packing]);
    expect(made.boards[shoes].name).toBe('Shoes');
  });

  it('a board inside that opens the copied one, home, or a board that is gone: back to the copy, home, and as it was', () => {
    const ws = trip();
    ws.boards.shoes = loose(loose(loose(ws.boards.shoes, createBoardCard('trip', 'up'), 400), createBoardCard('home', 'top'), 800), createBoardCard('gone', 'lost'), 1200);
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    expect(Object.keys(made.boards)).toHaveLength(3); // home isn't copied
    const shoes = Object.values(made.boards).find((b) => b.name === 'Shoes')!;
    expect(Object.values(shoes.cards).flatMap((c) => (c.kind === 'board' ? [c.boardId] : []))).toEqual([made.id, 'home', 'gone']);
  });

  it('the home board can be duplicated too', () => {
    const ws = trip();
    const made = duplicateBoards(ws, 'home', false, ids())!;
    expect(Object.values(made.boards).map((b) => b.name)).toEqual(['Home copy', 'Trip', 'Packing', 'Shoes']);
  });

  it('leaves the Completed card behind (one of a kind, as in copy and paste)', () => {
    const ws = trip();
    const done: CompletedCard = { ...(createCard('note', 'done') as unknown as CompletedCard), kind: 'completed', groups: [{ date: '2026-12-30', entries: [{ item: item('z', { done: true }), fromCardId: 'l1', fromTitle: 'l1', fromParentId: null }] }] };
    ws.boards.trip = loose(ws.boards.trip, done, 1200);
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    const copy = made.boards[made.id];
    expect(Object.values(copy.cards).some((c) => c.kind === 'completed')).toBe(false);
    expect(problems(copy)).toEqual([]);
    expect(copyFacts(ws, 'trip').cleanedUp).toBe(true);
  });

  it('never makes a second Journal, Habits or Main checklist board, and names a blank one', () => {
    const ws = trip();
    for (const name of ['Journal', 'Habits', 'Main checklist']) {
      ws.boards.packing = { ...ws.boards.packing, name };
      expect(Object.values(duplicateBoards(ws, 'trip', false, ids())!.boards)[1].name).toBe(`${name} copy`);
    }
    ws.boards.trip = { ...ws.boards.trip, name: ' ' };
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    expect(made.boards[made.id].name).toBe('Untitled board copy');
  });

  it('a copied Journal general note is an ordinary note, as when pasted', () => {
    const ws = trip();
    ws.boards.trip = loose(ws.boards.trip, { ...note('g', 'General notes\n\nhi'), general: 1 }, 1200);
    const made = duplicateBoards(ws, 'trip', false, ids())!;
    const copied = Object.values(made.boards[made.id].cards).find((c) => c.kind === 'note' && c.text.startsWith('General'))!;
    expect(copied).not.toHaveProperty('general');
  });

  it('reads back exactly as made after being saved', () => {
    const ws = trip();
    const made = duplicateBoards(ws, 'trip', false)!;
    const all = { ...ws, boards: { ...ws.boards, ...made.boards } };
    expect(readWorkspace(serializeWorkspace(all))!.ws).toEqual(all);
  });

  it('null for a board that isn’t there', () => {
    expect(duplicateBoards(trip(), 'nope', false)).toBeNull();
  });
});

describe('copyFacts', () => {
  it('says how many boards are inside, and whether anything is ticked or cleaned up', () => {
    const ws = trip();
    expect(copyFacts(ws, 'trip')).toEqual({ inside: 2, ticked: true, cleanedUp: false });
    expect(copyFacts(ws, 'shoes')).toEqual({ inside: 0, ticked: false, cleanedUp: false });
  });
  it('counts a tick on an inner board, a nested tick, and Won’t do', () => {
    const ws = trip();
    const only = (i: TodoItem) => ({ home: 'home', boards: { ...ws.boards, trip: loose({ ...createBoard(), name: 'T' }, list('x', [i])) } });
    expect(copyFacts(only(item('p', { children: [item('q', { done: true })] })), 'trip').ticked).toBe(true);
    expect(copyFacts(only(item('p', { wontDo: true })), 'trip').ticked).toBe(true);
    expect(copyFacts(only(item('p')), 'trip').ticked).toBe(false);
    expect(copyFacts(ws, 'packing').ticked).toBe(true);
  });
});
