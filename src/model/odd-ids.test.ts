import { describe, expect, it } from 'vitest';
import { createStore } from '../store/store';
import { createBoard } from './board';
import { mergeBoardSets } from './merge';
import { BOARD_VERSION, parseBoard } from './persist';
import { readPublicPage } from './publicPage';
import { readShare } from './sharing';
import type { CompletedCard, TodoCard } from './types';
import { boardLinks, boardTree, readWorkspace, SHARE_VERSION, WORKSPACE_VERSION } from './workspace';

// Gemini review, 2026-12-29: names every JavaScript object already has ("toString", "constructor",
// "__proto__"…) used as ids in saved data made loading crash. Anyone who may edit a shared board, or
// who made a backup file, can write any id. Such ids are dropped, like anything else unreadable.

const ODD = ['toString', 'constructor', 'hasOwnProperty', '__proto__', 'valueOf'];
const blank = { name: 'B', snap: true, cards: {}, columns: {}, order: [] };
const note = (text = 'hi') => ({ kind: 'note', text, x: 0, y: 0 });
/** As it would be in a file: `__proto__` written out as a key like any other. */
const json = (entries: [string, unknown][]) => `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${typeof v === 'string' && v.startsWith('{') ? v : JSON.stringify(v)}`).join(',')}}`;
const board = (over: Record<string, unknown>) => JSON.stringify({ version: BOARD_VERSION, board: { ...blank, ...over } });

describe('ids that every object already has', () => {
  for (const id of ODD) {
    it(`“${id}” in a board's order and in a container is left out`, () => {
      const b = parseBoard(board({ cards: { a: note() }, columns: { c: { title: 'C', cardIds: [id, 'a'] } }, order: [id, 'c'] }));
      expect(b.order).toEqual(['c']);
      expect(b.columns.c.cardIds).toEqual(['a']);
    });

    it(`a card or container called “${id}” is left out, and the rest loads`, () => {
      const raw = `{"version":${BOARD_VERSION},"board":{"name":"B","snap":true,"cards":${json([[id, note('odd')], ['a', note()]])},"columns":${json([[id, { title: 'odd', cardIds: [] }]])},"order":["a"]}}`;
      const b = parseBoard(raw);
      expect(Object.keys(b.cards)).toEqual(['a']);
      expect(Object.getPrototypeOf(b.cards)).toBe(Object.prototype);
      expect(Object.keys(b.columns)).toEqual([]);
      expect(b.order).toEqual(['a']);
    });

    it(`a board card that opens “${id}” is left out, so the list of boards can be drawn`, () => {
      const raw = JSON.stringify({ version: WORKSPACE_VERSION, home: 'home', boards: { home: { ...blank, cards: { a: { kind: 'board', boardId: id }, n: note() }, order: ['a', 'n'] } } });
      const { ws } = readWorkspace(raw)!;
      expect(boardLinks(ws.boards.home)).toEqual([]);
      expect(boardTree(ws)).toEqual([{ id: 'home', depth: 0 }]);
      expect(Object.keys(ws.boards.home.cards)).toEqual(['n']);
    });

    it(`a board, a home board and a Trash entry called “${id}” are left out`, () => {
      const boards = json([[id, blank], ['b1', blank]]);
      const trash = json([[id, { board: blank, deletedAt: Date.now(), cards: [] }]]);
      const { ws } = readWorkspace(`{"version":${WORKSPACE_VERSION},"home":${JSON.stringify(id)},"boards":${boards},"trash":${trash}}`)!;
      expect(Object.keys(ws.boards)).toEqual(['b1']);
      expect(ws.home).toBe('b1');
      expect(ws.trash).toBeUndefined();
    });

    it(`a board in Trash never goes back to a board or container called “${id}”`, () => {
      const card = { id: 'k', kind: 'board', boardId: 'gone' };
      const raw = JSON.stringify({
        version: WORKSPACE_VERSION,
        home: 'home',
        boards: { home: blank },
        trash: { gone: { board: blank, deletedAt: Date.now(), cards: [{ boardId: id, card }, { boardId: 'home', card, columnId: id, index: 0 }, { boardId: 'home', card: { ...card, id } }] } },
      });
      expect(readWorkspace(raw)!.ws.trash!.gone.cards).toEqual([{ boardId: 'home', card: expect.objectContaining({ id: 'k' }) }]);
    });

    it(`a checklist item called “${id}” is left out, and a completed item from it goes back without a crash`, () => {
      const item = (i: string) => ({ id: i, text: i, done: false, children: [] });
      const b = parseBoard(
        board({
          cards: {
            t: { kind: 'todo', title: 'L', items: [item(id), { ...item('a'), children: [item(id)] }] },
            done: { kind: 'completed', groups: [{ date: '2026-12-29', entries: [{ item: item('d'), fromCardId: id, fromTitle: 'L', fromParentId: id }] }] },
          },
          order: ['t', 'done'],
        }),
      );
      expect((b.cards.t as TodoCard).items).toEqual([expect.objectContaining({ id: 'a', children: [] })]);
      expect((b.cards.done as CompletedCard).groups[0].entries[0]).toMatchObject({ fromCardId: '', fromParentId: null });
    });

    it(`a shared board with “${id}” in it loads and combines with what is here`, () => {
      const raw = JSON.stringify({ version: SHARE_VERSION, home: 'root', boards: { root: { ...blank, cards: { a: note(), c: { kind: 'board', boardId: id } }, columns: { k: { title: '', cardIds: [id] } }, order: [id, 'a', 'k'] } } });
      const got = readShare(raw)!;
      expect(got.root).toBe('root');
      const mine = { root: { ...got.boards.root, name: 'Renamed' } };
      expect(mergeBoardSets(got.boards, mine, got.boards).root.name).toBe('Renamed');
    });

    it(`a public page with “${id}” in it loads`, () => {
      const page = readPublicPage(JSON.stringify({ version: 1, board: { ...blank, cards: { a: note() }, order: [id, 'a'] }, subBoards: {} }));
      expect(page?.board.order).toEqual(['a']);
    });
  }

  it('a backup with such ids restores, and the app goes on working', () => {
    const s = createStore(null, (fn) => fn());
    const raw = JSON.stringify({ version: WORKSPACE_VERSION, home: 'toString', boards: { h: { ...blank, name: 'From file', cards: { a: note('kept'), b: { kind: 'board', boardId: 'constructor' } }, order: ['toString', 'a', 'b'] }, h2: blank } });
    s.setShares([], true);
    expect(s.restoreBackup(raw)).toEqual([]);
    expect(s.getState().board.name).toBe('From file');
    s.newBoard();
    expect(boardTree(s.workspace()).length).toBe(3);
  });

  it('words that happen to be such names are kept: only ids are checked', () => {
    const b = parseBoard(board({ name: 'constructor', cards: { a: note('toString') }, order: ['a'] }));
    expect(b.name).toBe('constructor');
    expect(b.cards.a).toMatchObject({ text: 'toString' });
    expect(createBoard().order).toEqual([]);
  });
});
