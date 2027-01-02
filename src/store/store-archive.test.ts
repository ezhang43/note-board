import { describe, expect, it } from 'vitest';
import { archivedBoards } from '../model/archive';
import { JOURNAL_NAME } from '../model/journal';
import { BOARD_KEY } from '../model/persist';
import { ARCHIVE_ID, OPEN_BOARD_KEY, readWorkspace, serializeWorkspace } from '../model/workspace';
import { BOARD_SAVE_DELAY, createStore } from './store';

// Archiving finished boards (owner request, 2027-01-02): the store's side.

function memoryStorage(saved: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(saved));
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), map };
}

/** Home opens Trip, which opens Food; Recipes stands alone. Home is open. */
function start(storage = memoryStorage()) {
  const store = createStore(storage);
  const home = store.getState().boards.home;
  store.renameBoard('Home');
  const trip = store.addBoardCard();
  store.openBoard(trip);
  store.renameBoard('Trip');
  const food = store.addBoardCard();
  store.openBoard(food);
  store.renameBoard('Food');
  const recipes = store.newBoard();
  store.renameBoard('Recipes');
  store.openBoard(home);
  return { store, home, trip, food, recipes, storage };
}
const listed = (s: ReturnType<typeof start>['store']) => s.listedBoards().map((r) => s.boardName(r.id));

describe('archiving a board', () => {
  it('opens the board above it and takes it out of the menu; its card stays and still opens it', () => {
    const { store, home, trip, food } = start();
    store.openBoard(trip);
    expect(store.archiveBoard(trip)).toBe(true);
    expect(store.getState().boards.open).toBe(home);
    expect(listed(store)).toEqual(['Home', 'Recipes']);
    expect(Object.values(store.getState().board.cards).some((c) => c.kind === 'board' && c.boardId === trip)).toBe(true);
    store.openBoard(trip);
    expect(listed(store)).toEqual(['Home', 'Trip', 'Recipes']);
    expect(store.hiddenBoards()).toEqual([food]);
  });

  it('opens home from a board on its own, and from a board inside the archived one', () => {
    const { store, home, trip, food, recipes } = start();
    store.openBoard(recipes);
    store.archiveBoard(recipes);
    expect(store.getState().boards.open).toBe(home);
    store.openBoard(food);
    store.archiveBoard(trip);
    expect(store.getState().boards.open).toBe(home);
  });

  it('leaves the open board alone when another is archived, and its undo too', () => {
    const { store, home, recipes } = start();
    store.addCard('note');
    store.archiveBoard(recipes);
    expect(store.getState().boards.open).toBe(home);
    store.undo();
    expect(archivedBoards(store.workspace())).toEqual([recipes]);
    expect(Object.values(store.getState().board.cards).some((c) => c.kind === 'note')).toBe(false);
  });

  it('isn’t for the home board, a board already put away, or before shared boards are known', () => {
    const { store, home, trip, food, recipes } = start();
    expect(store.archiveBoard(home)).toBe(false);
    store.archiveBoard(trip);
    expect(store.canArchiveBoard(trip)).toBe(false);
    expect(store.canArchiveBoard(food)).toBe(false);
    expect(store.canArchiveBoard(ARCHIVE_ID)).toBe(false);
    store.setShares([], false);
    expect(store.archiveBoard(recipes)).toBe(false);
    store.setShares([], true);
    expect(store.archiveBoard(recipes)).toBe(true);
  });

  it('isn’t for the Journal board the menu leaves out', () => {
    const { store } = start();
    const id = store.newBoard();
    store.renameBoard(JOURNAL_NAME);
    expect(store.canArchiveBoard(id)).toBe(false);
  });

  it('is kept after a reload, with the board and everything in it', async () => {
    const { store, trip, storage } = start();
    const before = store.workspace().boards[trip];
    store.archiveBoard(trip);
    await new Promise((r) => setTimeout(r, BOARD_SAVE_DELAY + 20));
    const again = createStore(memoryStorage(Object.fromEntries(storage.map)));
    expect(listed(again)).toEqual(['Home', 'Recipes']);
    expect(again.workspace().boards[trip]).toEqual(before);
    expect(readWorkspace(storage.getItem(BOARD_KEY))!.ws.boards[trip]).toEqual(before);
  });

  it('never opens the list itself, even if an older copy of the app left it open', () => {
    const { store, home, trip, storage } = start();
    store.archiveBoard(trip);
    store.openBoard(ARCHIVE_ID);
    expect(store.getState().boards.open).toBe(home);
    store.flush();
    storage.setItem(OPEN_BOARD_KEY, ARCHIVE_ID);
    expect(createStore(memoryStorage(Object.fromEntries(storage.map))).getState().boards.open).toBe(home);
  });
});

describe('bringing a board back', () => {
  it('lists it again where it was, and can be done while it is open', () => {
    const { store, trip } = start();
    store.archiveBoard(trip);
    store.openBoard(trip);
    store.bringBackBoard(trip);
    expect(store.getState().boards.open).toBe(trip);
    expect(listed(store)).toEqual(['Home', 'Trip', 'Food', 'Recipes']);
    expect(store.canArchiveBoard(trip)).toBe(true);
  });

  it('happens when an old version brings the deleted board back', () => {
    const { store, recipes } = start();
    const then = store.workspace();
    store.archiveBoard(recipes);
    const list = store.workspace().boards[ARCHIVE_ID];
    store.deleteBoard(recipes);
    expect(archivedBoards({ ...then, boards: { ...then.boards, [ARCHIVE_ID]: list } })).toEqual([recipes]);
    store.restoreVersion(then);
    expect(listed(store)).toContain('Recipes');
  });
});

describe('restoring an old version', () => {
  it('leaves which boards are archived as it is now, also when the list isn’t here any more', () => {
    const { store, trip, recipes } = start();
    store.archiveBoard(recipes);
    const then = store.workspace();
    store.bringBackBoard(recipes);
    store.archiveBoard(trip);
    store.restoreVersion(then);
    expect(archivedBoards(store.workspace())).toEqual([trip]);

    const other = start(memoryStorage());
    const { [ARCHIVE_ID]: list } = then.boards;
    other.store.restoreVersion({ ...other.store.workspace(), boards: { ...other.store.workspace().boards, [ARCHIVE_ID]: list } });
    expect(other.store.workspace().boards[ARCHIVE_ID]).toBeUndefined();
  });
});

describe('Ctrl+arrow keys', () => {
  it('pass over archived boards and the boards inside them', () => {
    const { store, home, trip, recipes } = start();
    store.archiveBoard(trip);
    expect(store.moveBoard('down')).toBe(null);
    expect(store.moveBoard('next')).toBe(recipes);
    expect(store.moveBoard('previous')).toBe(home);
  });

  it('still go up and down from an archived board', () => {
    const { store, home, trip, food } = start();
    store.archiveBoard(trip);
    store.openBoard(trip);
    expect(store.moveBoard('down')).toBe(food);
    expect(store.moveBoard('up')).toBe(trip);
    expect(store.moveBoard('up')).toBe(home);
  });
});

describe('deleting an archived board', () => {
  it('goes to Trash, and Restore puts it back in the menu', () => {
    const { store, trip } = start();
    store.archiveBoard(trip);
    store.deleteBoard(trip);
    expect(archivedBoards(store.workspace())).toEqual([]);
    store.restoreTrashedBoard(trip);
    expect(listed(store)).toEqual(['Home', 'Trip', 'Food', 'Recipes']);
  });

  it('inside an archived board: Restore shows it in the menu too, with the board its card is on', () => {
    const { store, trip, food } = start();
    store.archiveBoard(trip);
    store.openBoard(food);
    store.deleteBoard(food);
    store.openBoard(store.getState().boards.home);
    store.restoreTrashedBoard(food);
    expect(listed(store)).toEqual(['Home', 'Trip', 'Food', 'Recipes']);
    expect(store.workspace().boards[ARCHIVE_ID]).toBeUndefined();
  });

  it('leaves a person with one board as before: a one-board backup is one change that Ctrl+Z undoes', () => {
    const store = createStore(memoryStorage());
    const id = store.newBoard();
    store.renameBoard('Done');
    store.archiveBoard(id);
    store.deleteBoard(id);
    expect(store.isFullBackup(serializeWorkspace({ home: 'home', boards: { home: store.getState().board } }))).toBe(false);
  });
});

describe('a board opened from an archived board and another one', () => {
  it('shows the same board above it in the path, for Ctrl+↑ and when it is deleted', () => {
    const { store, home, trip, food, recipes } = start();
    store.openBoard(recipes);
    store.addBoardCard();
    store.openBoard(home);
    const inner = store.listedBoards().find((r) => r.depth === 1 && r.id !== trip)!.id;
    // Recipes' card opens Food instead, so both Trip (archived) and Recipes open it.
    store.openBoard(recipes);
    store.replaceBoards({ [recipes]: { ...store.getState().board, cards: Object.fromEntries(Object.entries(store.getState().board.cards).map(([k, c]) => [k, { ...c, boardId: food } as typeof c])) }, [inner]: null });
    store.archiveBoard(trip);
    store.openBoard(food);
    expect(store.pathToOpen()).toEqual([recipes, food]);
    expect(store.moveBoard('up')).toBe(recipes);
    store.openBoard(food);
    store.deleteBoard(food);
    expect(store.getState().boards.open).toBe(recipes);
  });
});

describe('a list of archived boards left over with no board on it', () => {
  it('doesn’t count as a second board: a one-board backup replaces only the open board, and the download keeps its name', () => {
    const page = { name: 'Only', snap: true, cards: {}, columns: {}, order: [] };
    const note = { kind: 'note', id: 'archived_gone', x: 40, y: 40, text: 'Gone' };
    const saved = { version: 9, home: 'h', boards: { h: page, 'archived-boards': { ...page, name: 'Archived boards', cards: { archived_gone: note }, order: ['archived_gone'] } } };
    const store = createStore(memoryStorage({ [BOARD_KEY]: JSON.stringify(saved) }));
    expect(store.hasSeveralBoards()).toBe(false);
    expect(store.isFullBackup(JSON.stringify(saved))).toBe(false);
    expect(store.isFullBackup(JSON.stringify({ version: 9, home: 'h', boards: { h: page } }))).toBe(false);
  });
});

describe('restoring a one-board backup that still holds a left-over list of archived boards', () => {
  it('puts the backup’s home board on screen, never the list', () => {
    const page = { name: 'Only', snap: true, cards: {}, columns: {}, order: [] };
    const note = { kind: 'note', id: 'archived_gone', x: 40, y: 40, text: 'Gone' };
    const list = { ...page, name: 'Archived boards', cards: { archived_gone: note }, order: ['archived_gone'] };
    // The list comes first, as it does once a saved board's ids are sorted.
    const text = JSON.stringify({ version: 9, home: 'h', boards: { 'archived-boards': list, h: { ...page, name: 'From backup' } } });
    const store = createStore(memoryStorage());
    expect(store.restoreBackup(text)).toEqual([]);
    expect(store.getState().board.name).toBe('From backup');
    expect(store.getState().board.cards).toEqual({});
  });
});

