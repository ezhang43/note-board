import { describe, expect, it } from 'vitest';
import { addCard, createBoard } from './board';
import { createBoardCard, createCard } from './cards';
import { deepEqual } from './merge';
import { changesOnly, mergeWorkspaces, NOTHING } from './mergeWorkspace';
import type { Board, NoteCard } from './types';
import { boardLinks, withoutBoard, type Workspace } from './workspace';

const add = (b: Board, id: string, text = id) => addCard(b, { ...(createCard('note', id) as NoteCard), text }, { type: 'loose', x: 0, y: 0 });
const on = (ws: Workspace, id: string, fn: (b: Board) => Board): Workspace => ({ ...ws, boards: { ...ws.boards, [id]: fn(ws.boards[id]) } });
const trip = add({ ...createBoard(), name: 'Trip' }, 't');
const base: Workspace = { home: 'home', boards: { home: addCard(add(createBoard(), 'n'), createBoardCard('trip', 'link'), { type: 'loose', x: 0, y: 300 }), trip } };
const now = Date.now();

describe('combining a person’s own boards from two devices', () => {
  it('one side unchanged gives the other', () => {
    const mine = on(base, 'home', (b) => add(b, 'x'));
    expect(mergeWorkspaces(base, mine, base)).toBe(mine);
    expect(mergeWorkspaces(base, base, mine)).toBe(mine);
  });

  it('with nothing agreed before, every board of both is kept and mine wins where both have one', () => {
    const mine: Workspace = { home: 'home', boards: { home: { ...createBoard(), name: 'Mine' }, a: trip } };
    const theirs: Workspace = { home: 'home', boards: { home: { ...createBoard(), name: 'Theirs' }, b: trip } };
    const out = mergeWorkspaces(NOTHING, mine, theirs);
    expect(Object.keys(out.boards).sort()).toEqual(['a', 'b', 'home']);
    expect(out.boards.home.name).toBe('Mine');
  });

  it('with nothing agreed before, the cards of both home boards are kept', () => {
    const at = (id: string): Workspace => ({ home: 'home', boards: { home: add(createBoard(), id) } });
    expect(Object.keys(mergeWorkspaces(NOTHING, at('mine'), at('theirs')).boards.home.cards).sort()).toEqual(['mine', 'theirs']);
  });

  it('boards put in Trash on each side are both in Trash', () => {
    const two: Workspace = { ...base, boards: { ...base.boards, work: { ...trip, name: 'Work' } } };
    const out = mergeWorkspaces(two, withoutBoard(two, 'trip', now), withoutBoard(two, 'work', now));
    expect(Object.keys(out.trash!).sort()).toEqual(['trip', 'work']);
    expect(Object.keys(out.boards)).toEqual(['home']);
  });

  it('deleted for good on one side stays gone; restored on one side is live and out of Trash', () => {
    const gone = withoutBoard(base, 'trip', now);
    const purged: Workspace = { home: 'home', boards: gone.boards };
    const other = on(gone, 'home', (b) => add(b, 'x'));
    expect(mergeWorkspaces(gone, purged, other).trash).toBeUndefined();
    const restored: Workspace = { home: 'home', boards: base.boards };
    const out = mergeWorkspaces(gone, other, restored);
    expect(out.trash).toBeUndefined();
    expect(out.boards.trip).toBeDefined();
    expect(out.boards.home.cards.x).toBeDefined();
  });

  for (const way of ['mine', 'theirs'] as const)
    it(`a board deleted on one side and edited on the other stays, with its card, out of Trash (${way} edited)`, () => {
      const edited = on(base, 'trip', (b) => add(b, 'late'));
      const deleted = withoutBoard(base, 'trip', now);
      const out = way === 'mine' ? mergeWorkspaces(base, edited, deleted) : mergeWorkspaces(base, deleted, edited);
      expect(out.boards.trip.cards.late).toBeDefined();
      expect(out.boards.trip.cards.t).toBeDefined();
      expect(out.trash).toBeUndefined();
      expect(boardLinks(out.boards.home)).toEqual(['trip']);
    });

  it('a board no card opened, deleted on one side and edited on the other, stays without a new card, the same each time', () => {
    const alone: Workspace = { home: 'home', boards: { home: createBoard(), trip } };
    const edited = on(alone, 'trip', (b) => add(b, 'late'));
    const run = () => mergeWorkspaces(alone, edited, withoutBoard(alone, 'trip', now));
    expect(run().boards.trip.cards.late).toBeDefined();
    expect(run().boards.home.cards).toEqual({});
    expect(run().trash).toBeUndefined();
    expect(run()).toEqual(run());
  });

  it('the changes alone combine to the same as the whole boards', () => {
    const big: Workspace = { ...base, boards: { ...base.boards, still: { ...trip, name: 'Still' } } };
    const mine = withoutBoard(on(big, 'home', (b) => add(b, 'x')), 'trip', now);
    const theirs = on(big, 'still', (b) => add(b, 'y'));
    const [partBase, partMine] = changesOnly(big, mine);
    expect(partBase.boards.still).toBeUndefined();
    expect(deepEqual(mergeWorkspaces(partBase, partMine, theirs), mergeWorkspaces(big, mine, theirs))).toBe(true);
  });
});

it('boards opening each other, each deleted on one side and edited on the other, both keep their cards', () => {
  const b2 = addCard({ ...createBoard(), name: 'B' }, createBoardCard('a', 'toA'), { type: 'loose', x: 0, y: 0 });
  const all: Workspace = { home: 'home', boards: { home: addCard(createBoard(), createBoardCard('b', 'toB'), { type: 'loose', x: 0, y: 0 }), b: b2, a: createBoard() } };
  const mine = on(withoutBoard(all, 'a', now), 'b', (b) => add(b, 'late'));
  const theirs = on(withoutBoard(all, 'b', now), 'a', (b) => add(b, 'late2'));
  for (const out of [mergeWorkspaces(all, mine, theirs), mergeWorkspaces(all, theirs, mine)]) {
    expect(boardLinks(out.boards.home)).toEqual(['b']);
    expect(boardLinks(out.boards.b)).toEqual(['a']);
    expect(out.boards.b.cards.late).toBeDefined();
  }
});

describe('today’s Journal page begun on two devices', () => {
  const day = 'Wed 23 Dec 2026';
  const journal = (...notes: [string, string, NoteCard['rich']?][]): Workspace => ({
    home: 'home',
    boards: { home: createBoard(), j: notes.reduce((b, [id, text, rich]) => addCard(b, { ...(createCard('note', id) as NoteCard), text, ...(rich ? { rich } : {}) }, { type: 'loose', x: 0, y: 0 }), { ...createBoard(), name: 'Journal' }) },
  });
  const notes = (ws: Workspace) => Object.values(ws.boards.j.cards).map((c) => [c.id, (c as NoteCard).text]);
  const before = journal(['old', 'Tue 22 Dec 2026\n\nyesterday']);

  it('becomes one page with the words of both, the one online first', () => {
    const out = mergeWorkspaces(before, journal(['old', 'Tue 22 Dec 2026\n\nyesterday'], ['m', `${day}\n\nphone`]), journal(['old', 'Tue 22 Dec 2026\n\nyesterday'], ['t', `${day}\n\nlaptop`]));
    expect(notes(out)).toEqual([['old', 'Tue 22 Dec 2026\n\nyesterday'], ['t', `${day}\n\nlaptop\nphone`]]);
  });

  it('a page only opened on one of them adds nothing', () => {
    expect(notes(mergeWorkspaces(before, journal(['old', 'x'], ['m', `${day}\n\n`]), journal(['t', `${day}\n\nlaptop`])))).toContainEqual(['t', `${day}\n\nlaptop`]);
    expect(notes(mergeWorkspaces(before, journal(['m', `${day}\n\nphone`]), journal(['t', `${day}\n\n`])))).toEqual([['t', `${day}\n\nphone`]]);
  });

  it('keeps the formatting of both', () => {
    const bold: NoteCard['rich'] = [{ type: 'p', runs: [{ text: 'phone', b: true }] }];
    const out = mergeWorkspaces(before, journal(['m', `${day}\n\nphone`, bold]), journal(['t', `${day}\n\nlaptop`]));
    expect((out.boards.j.cards.t as NoteCard).rich).toEqual([{ type: 'p', runs: [{ text: 'laptop' }] }, ...bold!]);
  });

  it('typing on while the first save was joined goes into the joined page', () => {
    const sent = journal(['m', `${day}\n\nabc`]);
    const out = mergeWorkspaces(sent, journal(['m', `${day}\n\nabcd`]), journal(['t', `${day}\n\nlaptop\nabc`]));
    expect(notes(out)).toEqual([['t', `${day}\n\nlaptop\nabcd`]]);
  });

  it('a title changed while the first save was joined is kept, and so is one taken away', () => {
    const sent = journal(['m', `${day} Trip\n\nabc`]);
    const online = journal(['t', `${day} Trip\n\nlaptop\nabc`]);
    expect(notes(mergeWorkspaces(sent, journal(['m', `${day} Rome\n\nabc`]), online))).toEqual([['t', `${day} Rome\n\nlaptop\nabc`]]);
    expect(notes(mergeWorkspaces(sent, journal(['m', `${day}\n\nabc`]), online))).toEqual([['t', `${day}\n\nlaptop\nabc`]]);
  });

  it('but the other device’s own title stays', () => {
    const sent = journal(['m', `${day} Trip\n\nabc`]);
    const online = journal(['t', `${day} Work\n\nlaptop\nabc`]);
    expect(notes(mergeWorkspaces(sent, journal(['m', `${day} Rome\n\nabc`]), online))).toEqual([['t', `${day} Work\n\nlaptop\nabc`]]);
  });

  it('two notes with one day’s date on one device stay two', () => {
    const mine = journal(['a', `${day}\n\n1`], ['b', `${day}\n\n2`]);
    expect(notes(mergeWorkspaces(before, mine, journal(['old', 'changed'])))).toHaveLength(3);
  });
});
