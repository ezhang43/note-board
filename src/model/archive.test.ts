import { describe, expect, it } from 'vitest';
import { deletionCounts } from './account';
import { archivedBoards, insideArchived, isArchived, listedBoards, tuckedBoards, withArchived, withoutArchived } from './archive';
import { addCard, addColumn, createBoard } from './board';
import { createBoardCard, createCard, createColumn } from './cards';
import { duplicateBoards } from './duplicate';
import { mergeWorkspaces } from './mergeWorkspace';
import { findMatchesAcross } from './search';
import { boardsToShare, clashingBoards, groupBoardIds } from './sharing';
import { restoreFromTrash } from './trash';
import type { Board } from './types';
import { summarizeWorkspace } from './versions';
import { ARCHIVE_ID, boardTree, isLeftoverBoard, pathTo, readWorkspace, serializeWorkspace, withoutBoard, type Workspace } from './workspace';

// Archiving finished boards (owner request, 2027-01-02): out of the Boards menu, nothing deleted.

const named = (name: string): Board => ({ ...createBoard(), name });
const opens = (b: Board, ...ids: string[]): Board => ids.reduce((at, id) => addCard(at, createBoardCard(id, `k_${id}`), { type: 'loose', x: 0, y: 0 }), b);
const menu = (ws: Workspace, open = ws.home) => boardTree(listedBoards(ws, open)).map((r) => `${'-'.repeat(r.depth)}${r.id}`);
const archive = (ws: Workspace, ...ids: string[]) => ids.reduce((at, id) => withArchived(at, id), ws);

/** Home opens Trips and Work; Trips opens Paris, which opens Food. Recipes stands alone. */
const sample = (): Workspace => ({
  home: 'h',
  boards: {
    h: opens(named('Home'), 'trips', 'work'),
    trips: opens(named('Trips'), 'paris'),
    paris: opens(named('Paris'), 'food'),
    food: named('Food'),
    work: named('Work'),
    recipes: named('Recipes'),
  },
});

describe('archiving a board', () => {
  it('leaves every other board, and the board itself, exactly as they were', () => {
    const ws = sample();
    const after = withArchived(ws, 'trips');
    const { [ARCHIVE_ID]: list, ...rest } = after.boards;
    expect(rest).toEqual(ws.boards);
    for (const id of Object.keys(ws.boards)) expect(after.boards[id]).toBe(ws.boards[id]);
    expect(list.name).toBe('Archived boards');
    expect(ws).toEqual(sample());
    expect(isArchived(after, 'trips')).toBe(true);
    expect(isArchived(after, 'paris')).toBe(false);
  });

  it('takes it out of the Boards menu with the boards inside it, however deep', () => {
    expect(menu(sample())).toEqual(['h', '-trips', '--paris', '---food', '-work', 'recipes']);
    expect(menu(archive(sample(), 'trips'))).toEqual(['h', '-work', 'recipes']);
    expect(menu(archive(sample(), 'recipes'))).toEqual(['h', '-trips', '--paris', '---food', '-work']);
  });

  it('keeps a board inside it in the menu, in its other place, when a board that isn’t archived opens it too', () => {
    const ws = sample();
    ws.boards.recipes = opens(ws.boards.recipes, 'food');
    expect(menu(archive(ws, 'trips'))).toEqual(['h', '-work', 'recipes', '-food']);
  });

  it('never tucks the home board or what it opens away, even when the archived board opens it', () => {
    const ws = sample();
    ws.boards.trips = opens(ws.boards.trips, 'h');
    expect(menu(archive(ws, 'trips'))).toEqual(['h', '-work', 'recipes']);
    expect(withArchived(ws, 'h')).toBe(ws);
    expect(withArchived(ws, 'gone')).toBe(ws);
    expect(withArchived(ws, ARCHIVE_ID)).toBe(ws);
  });

  it('copes with boards that open each other', () => {
    const ws: Workspace = { home: 'h', boards: { h: named('Home'), a: opens(named('A'), 'b'), b: opens(named('B'), 'a') } };
    expect(menu(archive(ws, 'a'))).toEqual(['h']);
    expect(menu(archive(ws, 'b'))).toEqual(['h', 'a']); // the menu showed b inside a
    expect(menu(withoutArchived(archive(ws, 'b'), 'b'))).toEqual(['h', 'a', '-b']);
  });

  it('leaves the board above it, and that one’s other boards, in the menu when it has a card back up', () => {
    const ws: Workspace = { home: 'h', boards: { h: named('Home'), a_trips: opens(named('Trips'), 'paris', 'rome'), paris: opens(named('Paris'), 'a_trips'), rome: named('Rome') } };
    expect(menu(ws)).toEqual(['h', 'a_trips', '-paris', '-rome']);
    const after = archive(ws, 'paris');
    expect(menu(after)).toEqual(['h', 'a_trips', '-rome']);
    expect(insideArchived(after, 'paris')).toEqual([]);
  });

  it('a board inside it with a card back up to it still goes with it', () => {
    const ws = sample();
    ws.boards.paris = opens(ws.boards.paris, 'trips');
    expect(menu(archive(ws, 'trips'))).toEqual(['h', '-work', 'recipes']);
  });

  it('lists the archived boards newest first, each once, and says what went with them', () => {
    const ws = archive(sample(), 'recipes', 'trips', 'recipes');
    expect(archivedBoards(ws)).toEqual(['trips', 'recipes']);
    expect(insideArchived(ws, 'trips')).toEqual(['paris', 'food']);
    expect(insideArchived(ws, 'recipes')).toEqual([]);
    expect([...tuckedBoards(ws)].sort()).toEqual(['food', 'paris', 'recipes', 'trips']);
  });

  it('shows the board that is open in the menu, and still finds the way up from it', () => {
    const ws = archive(sample(), 'trips');
    expect(menu(ws, 'trips')).toEqual(['h', '-trips', '-work', 'recipes']);
    expect(pathTo(ws, 'paris')).toEqual(['h', 'trips', 'paris']);
  });

  it('keeps a blank, unnamed board that was archived', () => {
    const ws = { ...sample(), boards: { ...sample().boards, blank: named('') } };
    expect(isLeftoverBoard(ws, 'blank')).toBe(true);
    expect(isLeftoverBoard(archive(ws, 'blank'), 'blank')).toBe(false);
  });
});

describe('bringing a board back', () => {
  it('puts the menu back as it was', () => {
    const ws = withoutArchived(archive(sample(), 'trips', 'recipes'), 'trips');
    expect(menu(ws)).toEqual(['h', '-trips', '--paris', '---food', '-work']);
    expect(menu(withoutArchived(ws, 'recipes'))).toEqual(menu(sample()));
    expect(withoutArchived(ws, 'work')).toBe(ws);
    expect(withoutArchived(sample(), 'work')).toEqual(sample());
  });

  it('leaves nothing behind once no board is archived', () => {
    expect(withoutArchived(archive(sample(), 'trips'), 'trips')).toEqual(sample());
    expect(withoutBoard(archive(sample(), 'recipes'), 'recipes').boards[ARCHIVE_ID]).toBeUndefined();
  });

  it('brings an archived board above it back too, when it would still be out of the menu otherwise', () => {
    const both = archive(sample(), 'paris', 'trips');
    expect(menu(withoutArchived(both, 'trips'))).toEqual(['h', '-trips', '-work', 'recipes']);
    expect(menu(withoutArchived(both, 'paris'))).toEqual(menu(sample()));
    expect(menu(withoutArchived(archive(sample(), 'trips'), 'food'))).toEqual(menu(sample()));
  });
});

describe('the list of archived boards', () => {
  it('is saved in today’s format, and read back the same', () => {
    const ws = archive(sample(), 'trips', 'recipes');
    const back = readWorkspace(serializeWorkspace(ws))!.ws;
    expect(back).toEqual(ws);
    expect(archivedBoards(back)).toEqual(['recipes', 'trips']);
  });

  it('is never listed, searched or opened as a board of its own, nor taken for the home board', () => {
    const ws = archive(sample(), 'trips');
    expect(boardTree(ws).map((r) => r.id)).not.toContain(ARCHIVE_ID);
    expect(findMatchesAcross(ws, 'h', 'trips').map((m) => m.boardId)).toEqual(['trips']); // by its own name, not its line on the list
    expect(findMatchesAcross(ws, 'h', 'archived')).toEqual([]);
    const { h: _lost, ...boards } = ws.boards;
    expect(readWorkspace(JSON.stringify({ ...JSON.parse(serializeWorkspace(ws)), boards }))!.ws.home).not.toBe(ARCHIVE_ID);
  });

  it('never goes along with a shared or duplicated board, whatever a card on it says', () => {
    const ws = archive(sample(), 'recipes');
    const sneaky = { ...ws, boards: { ...ws.boards, work: opens(ws.boards.work, ARCHIVE_ID) } };
    expect(boardsToShare(sneaky, 'work', new Set())).toEqual(['work']);
    expect(groupBoardIds(sneaky, 'work', { work: ws.boards.work }, new Set())).toEqual(['work']);
    expect(Object.keys(duplicateBoards(sneaky, 'work', false)!.boards)).toHaveLength(1);
  });

  it('isn’t counted as a board of the person’s', () => {
    expect(summarizeWorkspace(archive(sample(), 'recipes', 'work'))).toEqual(summarizeWorkspace(sample()));
    expect(deletionCounts(Object.keys(archive(sample(), 'recipes').boards), []).boards).toBe(6);
  });

  it('can’t be swapped for one in a board someone shares', () => {
    expect(clashingBoards(sample(), { [ARCHIVE_ID]: named('Archived boards'), theirs: named('Theirs') }, [])).toEqual([ARCHIVE_ID]);
  });

  it('still works after an older copy of the app moved its notes into a container', () => {
    const ws = archive(sample(), 'trips', 'recipes');
    const list = ws.boards[ARCHIVE_ID];
    const [first] = list.order;
    const moved = addColumn({ ...list, order: list.order.slice(1) }, { ...createColumn('c1'), cardIds: [first] });
    const back = { ...ws, boards: { ...ws.boards, [ARCHIVE_ID]: addCard(moved, createCard('note', 'n1'), { type: 'loose', x: 0, y: 0 }) } };
    expect(archivedBoards(back).sort()).toEqual(['recipes', 'trips']);
    expect(menu(withoutArchived(back, 'trips'))).toEqual(menu(archive(sample(), 'recipes')));
  });

  it('keeps what two devices archived before either had the other’s', () => {
    const base = sample();
    const both = mergeWorkspaces(base, archive(base, 'trips'), archive(base, 'recipes'));
    expect(archivedBoards(both).sort()).toEqual(['recipes', 'trips']);
    const back = mergeWorkspaces(both, withoutArchived(both, 'trips'), { ...both, boards: { ...both.boards, work: named('Work 2') } });
    expect(archivedBoards(back)).toEqual(['recipes']);
    expect(back.boards.work.name).toBe('Work 2');
  });
});

describe('deleting an archived board', () => {
  it('takes it off the list, so Restore puts it back in the Boards menu', () => {
    const gone = withoutBoard(archive(sample(), 'trips', 'recipes'), 'trips', Date.now());
    expect(archivedBoards(gone)).toEqual(['recipes']);
    expect(Object.keys(gone.boards[ARCHIVE_ID].cards)).toHaveLength(1);
    expect(menu(restoreFromTrash(gone, 'trips'))).toEqual(['h', '-work', '-trips', '--paris', '---food']);
  });

  it('comes back to the menu even when its card goes back on a board that is archived', () => {
    const gone = withoutBoard(archive(sample(), 'trips', 'paris'), 'paris', Date.now());
    expect(menu(restoreFromTrash(gone, 'paris'))).toEqual(menu(sample()));
  });

  it('comes back to the menu even when it was archived on another device meanwhile', () => {
    const ws = archive(sample(), 'recipes');
    const gone = withoutBoard(ws, 'recipes', Date.now());
    const late = { ...gone, boards: { ...gone.boards, [ARCHIVE_ID]: ws.boards[ARCHIVE_ID] } };
    expect(archivedBoards(late)).toEqual([]);
    expect(isArchived(restoreFromTrash(late, 'recipes'), 'recipes')).toBe(false);
  });
});

describe('what the independent check found', () => {
  const sync = (base: Workspace, mine: Workspace, theirs: Workspace) => mergeWorkspaces(base, mine, theirs);

  it('a board brought back here stays back when another device archived something meanwhile', () => {
    const base = archive(sample(), 'work');
    const mine = withoutArchived(base, 'work'); // the last one: the list goes
    const theirs = archive(base, 'recipes');
    for (const merged of [sync(base, mine, theirs), sync(base, theirs, mine)]) {
      expect(archivedBoards(merged)).toEqual(['recipes']);
    }
  });

  it('a board brought back on both sides, or on one with another change elsewhere, leaves no empty list', () => {
    const base = archive(sample(), 'work');
    const back = withoutArchived(base, 'work');
    const theirs = { ...base, boards: { ...base.boards, food: named('Dinner') } };
    expect(sync(base, back, theirs).boards[ARCHIVE_ID]).toBeUndefined();
    expect(sync(base, theirs, back).boards[ARCHIVE_ID]).toBeUndefined();
    expect(sync(base, back, back).boards[ARCHIVE_ID]).toBeUndefined();
  });

  it('bringing back a board brings back the archived boards above it, not others that only point at it', () => {
    // Recipes (archived on its own) has a card for Paris, which sits inside Trips.
    const ws = sample();
    ws.boards.recipes = opens(named('Recipes'), 'paris');
    const both = archive(ws, 'trips', 'recipes');
    expect(archivedBoards(withoutArchived(both, 'food'))).toEqual(['recipes']);
    expect(archivedBoards(withoutArchived(both, 'paris'))).toEqual(['recipes']);
  });
});
