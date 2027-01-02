import { describe, expect, it } from 'vitest';
import { addCard, addColumn, createBoard } from './board';
import { createBoardCard, createCard, createColumn } from './cards';
import type { Board, BoardCard, NoteCard } from './types';
import {
  TRASH_DAYS,
  TRASH_MS,
  activeTrash,
  deleteFromTrash,
  formatTrashDates,
  pruneTrash,
  restoreFromTrash,
} from './trash';
import {
  WORKSPACE_VERSION,
  asVersion,
  readWorkspace,
  serializeWorkspace,
  withoutBoard,
  type Workspace,
} from './workspace';

const named = (name: string): Board => ({ ...createBoard(), name });

const DEC_4 = new Date(2026, 11, 4, 12, 0, 0).getTime();

function workspaceWithSubBoards(): Workspace {
  let home = named('Home');
  home = addCard(home, { ...(createCard('note', 'n1') as NoteCard), text: 'keep me' }, { type: 'loose', x: 40, y: 40 });
  const tripsCard: BoardCard = { ...createBoardCard('trips', 'bc1'), color: 'sky', w: 280, h: null };
  home = addCard(home, tripsCard, { type: 'loose', x: 320, y: 120 });

  let work = named('Work');
  work = addColumn(work, { ...createColumn('col1'), title: 'Projects', x: 60, y: 60 });
  work = addCard(work, createCard('note', 'wn1'), { type: 'column', columnId: 'col1', index: 0 });
  const workTripsCard = createBoardCard('trips', 'bc2');
  work = addCard(work, workTripsCard, { type: 'column', columnId: 'col1', index: 1 });

  let trips = named('Trips');
  trips = addCard(trips, { ...(createCard('note', 'tn1') as NoteCard), text: 'Paris flights' }, { type: 'loose', x: 20, y: 20 });
  trips = addCard(trips, createBoardCard('paris', 'bc3'), { type: 'loose', x: 300, y: 20 });

  const paris = named('Paris');

  return {
    home: 'home',
    boards: { home, work, trips, paris },
  };
}

describe('board trash model', () => {
  it('deleting a board puts it in Trash with deletion time and all board card places', () => {
    const ws = workspaceWithSubBoards();
    const after = withoutBoard(ws, 'trips', DEC_4);

    expect(after.boards.trips).toBeUndefined();
    expect(after.boards.home.cards.bc1).toBeUndefined();
    expect(after.boards.work.cards.bc2).toBeUndefined();
    expect(after.boards.work.columns.col1.cardIds).toEqual(['wn1']);
    // Sub-boards inside it stay alive and stand alone.
    expect(after.boards.paris).toEqual(ws.boards.paris);

    const entry = after.trash?.trips;
    expect(entry).toBeDefined();
    expect(entry!.deletedAt).toBe(DEC_4);
    expect(entry!.board).toEqual(ws.boards.trips);
    expect(entry!.cards).toHaveLength(2);
    expect(entry!.cards).toEqual(
      expect.arrayContaining([
        { boardId: 'home', card: ws.boards.home.cards.bc1 },
        { boardId: 'work', card: ws.boards.work.cards.bc2, columnId: 'col1', index: 1 },
      ]),
    );
  });

  it('home board cannot be deleted into Trash', () => {
    const ws = workspaceWithSubBoards();
    expect(withoutBoard(ws, 'home', DEC_4)).toBe(ws);
  });

  it('restoring puts the board and all its board cards back in their exact places and removes it from Trash', () => {
    const ws = workspaceWithSubBoards();
    const trashed = withoutBoard(ws, 'trips', DEC_4);
    const restored = restoreFromTrash(trashed, 'trips');

    expect(restored.boards.trips).toEqual(ws.boards.trips);
    expect(restored.trash).toBeUndefined();
    // Loose card back at (320, 120) with its color and width
    expect(restored.boards.home.cards.bc1).toEqual(ws.boards.home.cards.bc1);
    expect(restored.boards.home.order).toContain('bc1');
    // Column card back in col1 at index 1
    expect(restored.boards.work.cards.bc2).toEqual(ws.boards.work.cards.bc2);
    expect(restored.boards.work.columns.col1.cardIds).toEqual(['wn1', 'bc2']);
  });

  it('restore falls back to a loose card on home when the original board is gone', () => {
    const ws = workspaceWithSubBoards();
    // Remove bc1 from home so trips only had a card on work
    const onlyWork: Workspace = {
      ...ws,
      boards: {
        ...ws.boards,
        home: { ...ws.boards.home, cards: { n1: ws.boards.home.cards.n1 }, order: ['n1'] },
      },
    };
    const trashedTrips = withoutBoard(onlyWork, 'trips', DEC_4);
    const trashedWorkToo = withoutBoard(trashedTrips, 'work', DEC_4 + 1000);
    const restored = restoreFromTrash(trashedWorkToo, 'trips');

    expect(restored.boards.trips).toEqual(ws.boards.trips);
    expect(restored.trash?.trips).toBeUndefined();
    expect(restored.trash?.work).toBeDefined();
    const homeBoardCards = Object.values(restored.boards.home.cards).filter((c) => c.kind === 'board' && c.boardId === 'trips');
    expect(homeBoardCards).toHaveLength(1);
    expect(restored.boards.home.order).toContain(homeBoardCards[0].id);
  });

  it('restore falls back to a loose card on home when the original column is gone', () => {
    let home = named('Home');
    let work = named('Work');
    work = addColumn(work, { ...createColumn('col1'), title: 'Col', x: 0, y: 0 });
    work = addCard(work, createBoardCard('trips', 'bc1'), { type: 'column', columnId: 'col1', index: 0 });
    const ws: Workspace = { home: 'home', boards: { home, work, trips: named('Trips') } };

    const trashed = withoutBoard(ws, 'trips', DEC_4);
    // Delete col1 from work
    const noCol: Workspace = { ...trashed, boards: { ...trashed.boards, work: named('Work') } };
    const restored = restoreFromTrash(noCol, 'trips');

    expect(restored.boards.trips).toBeDefined();
    const homeCards = Object.values(restored.boards.home.cards).filter((c) => c.kind === 'board' && c.boardId === 'trips');
    expect(homeCards).toHaveLength(1);
    expect(restored.boards.home.order).toContain(homeCards[0].id);
  });

  it('restore puts one board card on home when none of its places exist (including standalone boards)', () => {
    const ws: Workspace = { home: 'home', boards: { home: named('Home'), solo: named('Solo') } };
    const trashed = withoutBoard(ws, 'solo', DEC_4);
    expect(trashed.trash?.solo.cards).toEqual([]);

    const restored = restoreFromTrash(trashed, 'solo');
    expect(restored.boards.solo).toEqual(ws.boards.solo);
    const homeCards = Object.values(restored.boards.home.cards).filter((c) => c.kind === 'board' && c.boardId === 'solo');
    expect(homeCards).toHaveLength(1);
    expect(restored.boards.home.order).toContain(homeCards[0].id);
  });

  it('two board cards in one column come back in their order (whatever order they were made in)', () => {
    let work = named('Work');
    work = addColumn(work, { ...createColumn('col1'), x: 60, y: 60 });
    work = addCard(work, createCard('note', 'n1'), { type: 'column', columnId: 'col1', index: 0 });
    work = addCard(work, createBoardCard('trips', 'bB'), { type: 'column', columnId: 'col1', index: 0 });
    work = addCard(work, createBoardCard('trips', 'bA'), { type: 'column', columnId: 'col1', index: 0 });
    expect(work.columns.col1.cardIds).toEqual(['bA', 'bB', 'n1']);
    const ws: Workspace = { home: 'home', boards: { home: named('Home'), work, trips: named('Trips') } };
    const back = restoreFromTrash(withoutBoard(ws, 'trips', DEC_4), 'trips');
    expect(back.boards.work.columns.col1.cardIds).toEqual(['bA', 'bB', 'n1']);
  });

  it('a card whose board can’t be changed here (skipBoard) goes on home instead', () => {
    const ws = workspaceWithSubBoards();
    const back = restoreFromTrash(withoutBoard(ws, 'trips', DEC_4), 'trips', { skipBoard: (id) => id === 'work' });
    expect(Object.values(back.boards.work.cards).some((c) => c.kind === 'board' && c.boardId === 'trips')).toBe(false);
    expect(Object.values(back.boards.home.cards).filter((c) => c.kind === 'board' && c.boardId === 'trips')).toHaveLength(2);
  });

  it('restoring an id not in Trash does nothing and does not crash', () => {
    const ws = workspaceWithSubBoards();
    expect(restoreFromTrash(ws, 'nonexistent')).toBe(ws);
  });

  it('deleteFromTrash removes an entry permanently and omits trash when empty', () => {
    const ws = workspaceWithSubBoards();
    const trashed = withoutBoard(ws, 'trips', DEC_4);
    const gone = deleteFromTrash(trashed, 'trips');
    expect(gone.trash).toBeUndefined();
    expect(deleteFromTrash(gone, 'trips')).toBe(gone);
  });

  it('expires entries older than 30 days on load and before save, using stored deletion time', () => {
    const ws = workspaceWithSubBoards();
    const trashed = withoutBoard(ws, 'trips', DEC_4);

    // Exactly 30 days later: still kept
    const at30 = DEC_4 + TRASH_MS;
    expect(pruneTrash(trashed.trash, at30)?.trips).toBeDefined();
    const rawAt30 = serializeWorkspace(trashed, at30);
    expect(readWorkspace(rawAt30, at30)!.ws.trash?.trips).toBeDefined();

    // 30 days + 1 ms later: dropped on load AND before save
    const past30 = DEC_4 + TRASH_MS + 1;
    expect(pruneTrash(trashed.trash, past30)).toBeUndefined();
    expect(readWorkspace(rawAt30, past30)!.ws.trash).toBeUndefined();
    const savedPast30 = serializeWorkspace(trashed, past30);
    expect(JSON.parse(savedPast30).trash).toBeUndefined();
  });

  it('handles invalid Trash data on load by dropping only bad entries without blocking boards', () => {
    const ws = workspaceWithSubBoards();
    const validEntry = withoutBoard(ws, 'trips', DEC_4).trash!.trips;
    const base = JSON.parse(serializeWorkspace({ home: 'home', boards: { home: ws.boards.home, work: ws.boards.work } }));

    // 1. trash is not an object
    for (const bad of [null, 'oops', 42, [1, 2]]) {
      const got = readWorkspace(JSON.stringify({ ...base, trash: bad }), DEC_4);
      expect(got).not.toBeNull();
      expect(got!.ws.trash).toBeUndefined();
      expect(got!.ws.boards.home.name).toBe('Home');
    }

    // 2. Mix of bad entries and one valid entry
    const raw = JSON.stringify({
      ...base,
      trash: {
        trips: validEntry,
        missingBoard: { deletedAt: DEC_4, cards: [] },
        badDate: { board: named('BadDate'), deletedAt: 'yesterday', cards: [] },
        nanDate: { board: named('NaN'), deletedAt: null, cards: [] },
        badCards: { board: named('BadCards'), deletedAt: DEC_4, cards: 'nope' },
        notAnObject: 'hello',
        // Same id as live board 'work' (a shared board still here on another device): both kept
        work: { board: named('Old Work'), deletedAt: DEC_4, cards: [] },
        // Entry for home board: dropped
        home: { board: named('Old Home'), deletedAt: DEC_4, cards: [] },
        // Future deletion time: clamped to now
        future: { board: named('Future'), deletedAt: DEC_4 + 10 * 86_400_000, cards: [] },
      },
    });
    const got = readWorkspace(raw, DEC_4)!;
    expect(Object.keys(got.ws.trash ?? {}).sort()).toEqual(['future', 'trips', 'work']);
    expect(got.ws.trash!.future.deletedAt).toBe(DEC_4);
    expect(got.ws.boards.work.name).toBe('Work');
    // It can't be restored while the board is live: nothing changes.
    expect(restoreFromTrash(got.ws, 'work')).toBe(got.ws);
  });

  it('older saved versions load with empty Trash, and versions above WORKSPACE_VERSION are refused', () => {
    expect(WORKSPACE_VERSION).toBeGreaterThanOrEqual(7);
    const ws = workspaceWithSubBoards();
    const raw = serializeWorkspace(ws, DEC_4);
    for (const v of [3, 4, 5, 6]) {
      const got = readWorkspace(asVersion(raw, v), DEC_4);
      expect(got).not.toBeNull();
      expect(got!.ws.trash).toBeUndefined();
    }
    expect(readWorkspace(asVersion(raw, WORKSPACE_VERSION + 1), DEC_4)).toBeNull();
  });

  it('formats dates as "Deleted Dec 4 · goes Jan 3" and lists active Trash newest first', () => {
    expect(TRASH_DAYS).toBe(30);
    expect(formatTrashDates(DEC_4)).toBe('Deleted Dec 4 · goes Jan 3');

    const ws = workspaceWithSubBoards();
    let t = withoutBoard(ws, 'trips', DEC_4);
    t = withoutBoard(t, 'work', DEC_4 + 5000);
    const list = activeTrash(t.trash, DEC_4 + 10000);
    expect(list.map((e) => e.id)).toEqual(['work', 'trips']);
    // One whose board is still live (a shared board on another device) isn't listed.
    expect(activeTrash(t.trash, DEC_4 + 10000, { work: named('Work') }).map((e) => e.id)).toEqual(['trips']);
  });
});

describe('the list of archived boards in Trash', () => {
  it('is never listed, even when an older open tab deleted it like a board', () => {
    const entry = { board: createBoard(), deletedAt: 1000, cards: [] };
    expect(activeTrash({ 'archived-boards': entry, b1: entry }, 2000).map((t) => t.id)).toEqual(['b1']);
  });
});

