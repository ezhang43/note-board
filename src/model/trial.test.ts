import { BOARD_KEY } from './persist';
import { NOT_NOW_KEY, TRIAL } from './trialKey';
import { describe, expect, it } from 'vitest';
import { addCard, createBoard, renameBoard } from './board';
import { DEFAULT_BOARD_NAME } from './constants';
import { HABITS_NAME } from './habits';
import { JOURNAL_NAME, findJournalBoard } from './journal';
import { CHECKLIST_NAME, CHECKLIST_TITLE } from './mainChecklist';
import { TRIAL_NAME, promisesTrial, trialBoards, written } from './trial';
import { contentHash } from './versions';
import { serializeWorkspace } from './workspace';
import type { Board, Card } from './types';
import { HOME_ID, type Workspace } from './workspace';

// What of a board tried before signing in goes into the account, and under which names and ids.

let n = 0;
const makeId = (p: string) => `${p}-new${++n}`;
const spot = { type: 'loose', x: 0, y: 0 } as const;
const note = (text: string, id = `n${++n}`): Card => ({ id, kind: 'note', text, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null });
const boardCard = (boardId: string): Card => ({ id: `c${++n}`, kind: 'board', boardId, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null }) as Card;
const todo = (title: string, text: string): Card =>
  ({ id: `t${++n}`, kind: 'todo', title, items: [{ id: `i${++n}`, text, done: false, children: [] }], completedOpen: false, color: 'butter', collapsed: false, x: 0, y: 0, w: null, h: null }) as Card;
const holding = (name: string, ...cards: Card[]): Board => cards.reduce((b, c) => addCard(b, c, spot), renameBoard(createBoard(), name));
const ws = (boards: Record<string, Board>): Workspace => ({ home: HOME_ID, boards });
const empty = ws({ [HOME_ID]: createBoard() });

describe('the boards a trial adds to an account', () => {
  it('nothing when nothing was written on it', () => {
    expect(trialBoards(empty, empty, [], null, makeId)).toBeNull();
    expect(trialBoards(ws({ [HOME_ID]: holding('', note('  ')) }), empty, [], null, makeId)).toBeNull();
  });

  it('its home board comes as a new board with a new id, never over the account’s home', () => {
    const home = holding(DEFAULT_BOARD_NAME, note('Milk'));
    const got = trialBoards(ws({ [HOME_ID]: home }), empty, [], null, makeId)!;
    const ids = Object.keys(got.boards);
    expect(ids).toHaveLength(1);
    expect(ids[0]).not.toBe(HOME_ID);
    expect(got.open).toBe(ids[0]);
    // Not "My first board", which the account's own home may be called too.
    expect(got.boards[ids[0]]).toEqual({ ...home, name: TRIAL_NAME });
    expect(got.shown).toBe(1);
  });

  it('a name the person gave is kept', () => {
    const got = trialBoards(ws({ [HOME_ID]: holding('Trip', note('Milk')) }), empty, [], null, makeId)!;
    expect(got.boards[got.open!].name).toBe('Trip');
  });

  it('boards inside boards come along, their cards opening the new ids, and the one last open opens', () => {
    const got = trialBoards(ws({ [HOME_ID]: holding('Trip', boardCard('b1')), b1: holding('Packing', note('Socks'), boardCard(HOME_ID)) }), empty, [], 'b1', makeId)!;
    expect(got.shown).toBe(2);
    const byName = (name: string) => Object.entries(got.boards).find(([, b]) => b.name === name)!;
    const [trip, packing] = [byName('Trip'), byName('Packing')];
    expect(got.boards).not.toHaveProperty('b1');
    expect(Object.values(trip[1].cards).map((c) => c.kind === 'board' && c.boardId)).toEqual([packing[0]]);
    expect(Object.values(packing[1].cards).flatMap((c) => (c.kind === 'board' ? [c.boardId] : []))).toEqual([trip[0]]);
    expect(got.open).toBe(packing[0]);
  });

  it('an empty board comes only when a card opens it or it was named', () => {
    const got = trialBoards(ws({ [HOME_ID]: holding('Trip', boardCard('b1')), b1: renameBoard(createBoard(), ''), b2: renameBoard(createBoard(), ''), b3: renameBoard(createBoard(), 'Ideas') }), empty, [], null, makeId)!;
    expect(Object.values(got.boards).map((b) => b.name).sort()).toEqual(['', 'Ideas', 'Trip']);
  });

  it('a Journal comes as the account’s Journal when it has none', () => {
    const got = trialBoards(ws({ [HOME_ID]: createBoard(), j: holding(JOURNAL_NAME, note('Fri 1 Jan 2027\nHello')) }), empty, [], null, makeId)!;
    expect(Object.values(got.boards).map((b) => b.name)).toEqual([JOURNAL_NAME]);
    // A hidden board isn't opened, nor counted as one of the boards.
    expect(got.open).toBeNull();
    expect(got.shown).toBe(0);
  });

  it('a Journal never takes the place of the account’s own: it comes as an ordinary board beside it', () => {
    const account = ws({ [HOME_ID]: createBoard(), zz: holding(JOURNAL_NAME, note('Thu 31 Dec 2026\nMine')) });
    const got = trialBoards(ws({ [HOME_ID]: createBoard(), a: holding(JOURNAL_NAME, note('Fri 1 Jan 2027\nHello')) }), account, [], null, () => 'aa')!;
    expect(got.boards.aa.name).toBe('Journal (tried)');
    expect(findJournalBoard({ home: HOME_ID, boards: { ...account.boards, ...got.boards } }, [])).toBe('zz');
    expect(got.shown).toBe(1);
  });

  it('a Journal someone shared is not the account’s own', () => {
    const account = ws({ [HOME_ID]: createBoard(), s: holding(JOURNAL_NAME, note('Thu 31 Dec 2026\nTheirs')) });
    const got = trialBoards(ws({ [HOME_ID]: createBoard(), a: holding(JOURNAL_NAME, note('Fri 1 Jan 2027\nHello')) }), account, ['s'], null, makeId)!;
    expect(Object.values(got.boards)[0].name).toBe(JOURNAL_NAME);
  });

  it('a Main checklist with nothing on it is left out; a titled checklist of the person’s own is not', () => {
    expect(trialBoards(ws({ [HOME_ID]: createBoard(), m: holding(CHECKLIST_NAME, todo(CHECKLIST_TITLE, '')) }), empty, [], null, makeId)).toBeNull();
    const got = trialBoards(ws({ [HOME_ID]: holding('', todo('Groceries', '')) }), empty, [], null, makeId)!;
    expect(got.shown).toBe(1);
  });

  it('a weight goal or a saved view alone is something to keep', () => {
    const got = trialBoards(ws({ [HOME_ID]: createBoard(), h: { ...renameBoard(createBoard(), HABITS_NAME), weightGoal: { targetKg: 70 } } }), empty, [], null, makeId)!;
    expect(Object.values(got.boards)).toMatchObject([{ name: HABITS_NAME, weightGoal: { targetKg: 70 } }]);
    const view = trialBoards(ws({ [HOME_ID]: { ...createBoard(), scenes: [{ id: 's1', name: 'Start', x: 0, y: 0, zoom: 1 }] } }), empty, [], null, makeId)!;
    expect(view.shown).toBe(1);
  });

  it('a Journal page that was only opened (its date, nothing under it) is nothing to keep; one with a word on it is', () => {
    const day = (text: string) => ws({ [HOME_ID]: createBoard(), j: holding(JOURNAL_NAME, note(text)) });
    expect(trialBoards(day('Fri 1 Jan 2027\n\n'), empty, [], null, makeId)).toBeNull();
    expect(trialBoards(day('Fri 1 Jan 2027\n\nHi'), empty, [], null, makeId)).not.toBeNull();
    expect(trialBoards(day('Fri 1 Jan 2027 Beach\n\n'), empty, [], null, makeId)).not.toBeNull();
    // The same words on a board of the person's own are theirs.
    expect(trialBoards(ws({ [HOME_ID]: holding('', note('Fri 1 Jan 2027')) }), empty, [], null, makeId)).not.toBeNull();
  });

  it('whether anything was written counts every board, not only the open one', () => {
    expect(written(empty)).toBe(false);
    expect(written(ws({ [HOME_ID]: createBoard(), j: holding(JOURNAL_NAME, note('Fri 1 Jan 2027\n\nHi')) }))).toBe(true);
  });

  it('changes neither the trial nor the account it is given', () => {
    const trial = ws({ [HOME_ID]: holding('Trip', boardCard('b1')), b1: holding('Packing', note('Socks')) });
    const account = ws({ [HOME_ID]: holding('Mine', note('Keep')) });
    const before = JSON.stringify([trial, account]);
    trialBoards(trial, account, [], null, makeId);
    expect(JSON.stringify([trial, account])).toBe(before);
  });
});

describe('what the sign-in screen may promise', () => {
  const raw = serializeWorkspace(ws({ [HOME_ID]: holding('Trip', note('Milk')) }));

  const kept = (board: string | null, notNow: string | null = null) => ({
    getItem: (k: string) => (k === TRIAL + BOARD_KEY ? board : k === NOT_NOW_KEY ? notNow : null),
  });

  it('only a trial that will be asked about: something on it, readable, and not turned down as it is now', () => {
    expect(promisesTrial(kept(raw))).toBe(true);
    expect(promisesTrial(kept(raw, 'another'))).toBe(true);
    expect(promisesTrial(kept(raw, contentHash(raw)))).toBe(false);
    expect(promisesTrial(kept(serializeWorkspace(empty)))).toBe(false);
    expect(promisesTrial(kept('{"version":99,"home":"home","boards":{}}'))).toBe(false);
    expect(promisesTrial(kept(null))).toBe(false);
  });
});
