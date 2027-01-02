import { describe, expect, it } from 'vitest';
import { addCard, addColumn, createBoard } from './board';
import { createBoardCard, createCard, createColumn } from './cards';
import { boardColors, dimmed, isDimming, NO_DIM, type DimFilter } from './dim';
import type { Board, CompletedCard, NoteCard, TodoCard, TodoItem } from './types';

// Dim cards that don't match (owner request 2027-01-02: "dim cards that don't match a filter").

const item = (id: string, text: string, done = false, children: TodoItem[] = [], more: Partial<TodoItem> = {}): TodoItem => ({ id, text, done, children, ...more });
const list = (id: string, title: string, items: TodoItem[]): TodoCard => ({ ...(createCard('todo', id) as TodoCard), title, items });
const loose = { type: 'loose', x: 0, y: 0 } as const;
const inside = (columnId: string, index: number) => ({ type: 'column', columnId, index }) as const;

/** An ocean container "Trip" (an open list, a finished list), a plain one "Home" (a note tinted tomato), and loose cards. */
function board(): Board {
  let b = createBoard();
  b = addColumn(b, { ...createColumn('trip'), title: 'Trip', color: 'ocean' });
  b = addColumn(b, { ...createColumn('home'), title: 'Home' });
  b = addColumn(b, { ...createColumn('empty'), title: 'Empty', color: 'mint' });
  b = addCard(b, list('pack', 'Pack', [item('i1', 'Socks', true), item('i2', 'Passport')]), inside('trip', 0));
  b = addCard(b, list('done', 'Booked', [item('i3', 'Flight', true)]), inside('trip', 1));
  b = addCard(b, { ...(createCard('note', 'tint') as NoteCard), titleColor: 'tomato', text: 'Call the plumber' }, inside('home', 0));
  b = addCard(b, { ...(createCard('note', 'n1') as NoteCard), text: 'Passport number' }, loose);
  return addCard(b, { ...(createCard('note', 'n2') as NoteCard), text: 'Groceries' }, loose);
}

const off = (filter: Partial<DimFilter>, query = '', b = board()) => [...dimmed(b, { ...NO_DIM, ...filter }, query).ids].sort();

describe('dimming the cards that do not match', () => {
  it('nothing is dimmed without a filter, or by "Matches" with nothing typed', () => {
    expect(off({})).toEqual([]);
    expect(off({}, 'passport')).toEqual([]);
    expect(off({ words: true }, '  ')).toEqual([]);
    expect(isDimming({ ...NO_DIM, words: true }, ' ')).toBe(false);
    expect(isDimming({ ...NO_DIM, words: true }, 'a')).toBe(true);
    expect(isDimming({ ...NO_DIM, open: true }, '')).toBe(true);
  });

  it('Open items keeps the lists with something left to do, and the container they are in', () => {
    expect(off({ open: true })).toEqual(['done', 'empty', 'home', 'n1', 'n2']);
  });

  it('an item that is ticked, blank or Won’t do is not left to do; an open sub-item is', () => {
    const only = (items: TodoItem[]) => off({ open: true }, '', addCard(createBoard(), list('l', 'L', items), loose));
    expect(only([item('a', 'x', true), item('b', '  '), item('c', 'skip', false, [], { wontDo: true })])).toEqual(['l']);
    expect(only([item('a', 'x', true, [item('b', 'y')])])).toEqual([]);
  });

  it('a color keeps the containers of that color with every card in them, and the cards tinted with it', () => {
    expect(off({ colors: ['ocean'] })).toEqual(['empty', 'home', 'n1', 'n2']);
    expect(off({ colors: ['tomato'] })).toEqual(['empty', 'n1', 'n2', 'trip']);
    expect(off({ colors: ['tomato', 'mint'] })).toEqual(['n1', 'n2', 'trip']);
  });

  it('Found words keeps the cards Search finds the words in; a container found by its title keeps all its cards', () => {
    expect(off({ words: true }, 'passport')).toEqual(['done', 'empty', 'home', 'n2']);
    expect(off({ words: true }, 'trip')).toEqual(['empty', 'home', 'n1', 'n2']);
  });

  it('several filters together keep only what matches all of them', () => {
    expect(off({ open: true, colors: ['ocean'] })).toEqual(['done', 'empty', 'home', 'n1', 'n2']);
    expect(off({ words: true, colors: ['ocean'] }, 'flight')).toEqual(['empty', 'home', 'n1', 'n2', 'pack']);
    expect(off({ open: true, colors: ['tomato'] })).toEqual(['empty', 'home', 'n1', 'n2', 'trip']);
  });

  it('a dimmed container does not dim its cards a second time', () => {
    expect(off({ colors: ['mint'] })).not.toContain('pack');
  });

  it('counts the cards that stay bright out of those on the board, leaving out the Completed record', () => {
    const { kind: _kind, ...base } = createBoardCard('x', 'c');
    const record: CompletedCard = { ...base, kind: 'completed', groups: [] };
    const b = addCard(board(), record, loose);
    expect(dimmed(b, { ...NO_DIM, open: true }, '')).toMatchObject({ kept: 1, total: 5 });
    expect(dimmed(b, { ...NO_DIM, words: true }, 'zebra')).toMatchObject({ kept: 0, total: 5 });
    expect(off({ open: true }, '', b)).not.toContain('c');
  });

  it('a board card has a color of its own only', () => {
    const b = addCard(createBoard(), { ...createBoardCard('other', 'bc'), titleColor: 'rose' }, loose);
    expect(off({ colors: ['rose'] }, '', b)).toEqual([]);
    expect(off({ open: true }, '', b)).toEqual(['bc']);
  });

  it('changes nothing on the board', () => {
    const b = board();
    const before = JSON.stringify(b);
    dimmed(b, { words: true, open: true, colors: ['ocean'] }, 'passport');
    expect(JSON.stringify(b)).toBe(before);
  });
});

describe('the colors to pick from', () => {
  it('are those in use on the board, in the Color menu’s order, with the picked ones kept', () => {
    expect(boardColors(board(), [])).toEqual(['mint', 'tomato', 'ocean']);
    expect(boardColors(board(), ['butter', 'ocean'])).toEqual(['butter', 'mint', 'tomato', 'ocean']);
    expect(boardColors(createBoard(), [])).toEqual([]);
  });
});
