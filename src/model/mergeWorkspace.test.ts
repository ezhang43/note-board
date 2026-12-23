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

  it('the changes alone combine to the same as the whole boards', () => {
    const big: Workspace = { ...base, boards: { ...base.boards, still: { ...trip, name: 'Still' } } };
    const mine = withoutBoard(on(big, 'home', (b) => add(b, 'x')), 'trip', now);
    const theirs = on(big, 'still', (b) => add(b, 'y'));
    const part = changesOnly(big, mine);
    expect(part.base.boards.still).toBeUndefined();
    expect(deepEqual(mergeWorkspaces(part.base, part.mine, theirs), mergeWorkspaces(big, mine, theirs))).toBe(true);
  });
});
