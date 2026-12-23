import { afterEach, describe, expect, it, vi } from 'vitest';
import { addCard, createBoard } from '../model/board';
import { createCard } from '../model/cards';
import { BOARD_KEY } from '../model/persist';
import { parseWorkspace, readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
import { BOARD_SAVE_DELAY, createStore } from './store';
import { SYNC_DELAY, startSync, type Remote, type RemoteDoc } from './sync';
import { deleteBoardSafely, localVersionStore } from './versions';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    map,
  };
}

function fakeRemote() {
  let doc: RemoteDoc | null = null;
  const watchers: ((d: RemoteDoc | null) => void)[] = [];
  const written: RemoteDoc[] = [];
  const remote: Remote = {
    watch(onChange) {
      watchers.push(onChange);
      queueMicrotask(() => onChange(doc));
      return () => {};
    },
    async write(next) {
      doc = next;
      written.push(next);
    },
  };
  return {
    remote,
    written,
    set(next: RemoteDoc | null) {
      doc = next;
      watchers.forEach((w) => w(next));
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('board trash in store and sync', () => {
  it('deleteBoard puts board in Trash; restoreTrashedBoard puts it and its card back; Ctrl+Z does not lose the restored board', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    store.openBoard(subId);
    store.renameBoard('Ideas');
    store.addCard('note');
    store.openBoard(store.getState().boards.home);

    store.deleteBoard(subId);
    expect(store.workspace().boards[subId]).toBeUndefined();
    expect(store.workspace().trash?.[subId]).toBeDefined();
    expect(store.workspace().trash?.[subId].board.name).toBe('Ideas');

    store.restoreTrashedBoard(subId);
    expect(store.workspace().boards[subId]?.name).toBe('Ideas');
    expect(store.workspace().trash?.[subId]).toBeUndefined();
    const cardsOnHome = Object.values(store.getState().board.cards).filter((c) => c.kind === 'board' && c.boardId === subId);
    expect(cardsOnHome).toHaveLength(1);

    // Ctrl+Z undoes the card landing on home, but must never lose the restored board itself.
    store.undo();
    expect(store.workspace().boards[subId]?.name).toBe('Ideas');
    expect(Object.values(store.getState().board.cards).filter((c) => c.kind === 'board' && c.boardId === subId)).toHaveLength(0);
  });

  it('deleteTrashedBoard removes the entry and saves to storage', () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    const store = createStore(storage);
    const subId = store.addBoardCard();
    store.deleteBoard(subId);
    vi.advanceTimersByTime(BOARD_SAVE_DELAY + 10);
    expect(readWorkspace(storage.getItem(BOARD_KEY))!.ws.trash?.[subId]).toBeDefined();

    store.deleteTrashedBoard(subId);
    expect(store.workspace().trash?.[subId]).toBeUndefined();
    vi.advanceTimersByTime(BOARD_SAVE_DELAY + 10);
    expect(readWorkspace(storage.getItem(BOARD_KEY))!.ws.trash).toBeUndefined();
  });

  it('boards shared with this person cannot be deleted into Trash', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    store.setShares([{ id: 's1', root: subId, boards: [subId], owner: false, ownerUid: 'alice', people: [], links: { edit: null, comment: null, view: null, roles: false }, role: 'edit' }], true);
    store.deleteBoard(subId);
    expect(store.workspace().boards[subId]).toBeDefined();
    expect(store.workspace().trash?.[subId]).toBeUndefined();
  });

  it('a board inside someone else’s share (Can edit) is deleted as before but never goes to this person’s Trash', () => {
    const store = createStore(memoryStorage());
    const root = store.addBoardCard();
    store.openBoard(root);
    const inner = store.addBoardCard();
    store.openBoard(store.getState().boards.home);
    store.setShares([{ id: 's1', root, boards: [root, inner], owner: false, ownerUid: 'alice', people: [], links: { edit: null, comment: null, view: null, roles: false }, role: 'edit' }], true);
    store.deleteBoard(inner);
    expect(store.workspace().boards[inner]).toBeUndefined();
    expect(store.workspace().trash?.[inner]).toBeUndefined();
  });

  it('the Habits board can’t be deleted, also while it is open, and says so (canDeleteBoard)', () => {
    const store = createStore(memoryStorage(), (fn) => fn());
    store.setViewportSize({ width: 1000, height: 800 });
    store.setShares([], true);
    store.openHabits();
    store.addHabit('Walk');
    store.openHabits(); // closes the panel
    const habits = store.habitsBoard()!;
    expect(habits).toBeTruthy();
    store.openBoard(habits);
    expect(store.canDeleteBoard(habits)).toBe(false);
    store.deleteBoard(habits);
    expect(store.workspace().boards[habits]).toBeDefined();
    const other = store.addBoardCard();
    expect(store.canDeleteBoard(other)).toBe(true);
    expect(store.canDeleteBoard(store.getState().boards.home)).toBe(false);
    // Until it is known which boards are shared (just after sign-in), no board can be deleted.
    store.setShares([], false);
    expect(store.canDeleteBoard(other)).toBe(false);
  });

  it('Restore while an old version is previewed puts the cards back too (the preview is put away first)', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    store.deleteBoard(subId);
    store.previewVersion({ id: 'v1', savedAt: 1, boards: 1, cards: 0 } as never, store.getState().board);
    store.restoreTrashedBoard(subId);
    expect(store.getState().ui.preview).toBeNull();
    expect(Object.values(store.getState().board.cards).filter((c) => c.kind === 'board' && c.boardId === subId)).toHaveLength(1);
  });

  it('a card with no place left goes on home near home’s own view, not the open board’s', () => {
    const store = createStore(memoryStorage());
    const x = store.newBoard();
    store.renameBoard('X');
    const subId = store.addBoardCard();
    store.openBoard(store.getState().boards.home);
    store.deleteBoard(subId); // its card was on X
    store.deleteBoard(x); // then X goes too: no place left
    store.newBoard();
    store.renameBoard('Elsewhere');
    store.panBy(-5000, -5000);
    store.restoreTrashedBoard(subId);
    const home = store.workspace().boards[store.getState().boards.home];
    const card = Object.values(home.cards).find((c) => c.kind === 'board' && c.boardId === subId)!;
    expect(Math.abs(card.x) + Math.abs(card.y)).toBeLessThan(2000);
  });

  it('a board this person shared goes to their Trash when deleted, and comes back as a private board', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    const share = { id: 's1', root: subId, boards: [subId], owner: true, ownerUid: 'me', people: [], links: { edit: null, comment: null, view: null, roles: false }, role: 'edit' as const };
    store.setShares([share], true);
    store.deleteBoard(subId);
    expect(store.workspace().trash?.[subId]).toBeDefined();
    store.setShares([], true); // the share is gone for everyone
    store.restoreTrashedBoard(subId);
    expect(store.workspace().boards[subId]).toBeDefined();
    expect(store.getState().ui.shares).toEqual([]);
  });

  it('restoreVersion keeps current Trash (and drops from Trash only boards restored by the version)', () => {
    const store = createStore(memoryStorage());
    const oldWs = store.workspace();
    const a = store.addBoardCard();
    const b = store.addBoardCard();
    store.deleteBoard(a);
    store.deleteBoard(b);
    expect(Object.keys(store.workspace().trash ?? {}).sort()).toEqual([a, b].sort());

    store.restoreVersion(oldWs);
    // Neither a nor b was in oldWs, so both remain in Trash.
    expect(Object.keys(store.workspace().trash ?? {}).sort()).toEqual([a, b].sort());
  });

  it('a shared board deleted by its owner on another device keeps the Trash entry that device synced (cards and all)', () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    const before = store.workspace();
    store.deleteBoard(x);
    const synced = store.workspace().trash![x];
    expect(synced.cards).toHaveLength(1);
    // As sync shows it: the other device's copy (card gone, Trash has it) with the shared board still here.
    store.replaceWorkspace({ ...store.workspace(), boards: { ...store.workspace().boards, [x]: before.boards[x] } });
    store.shareDeleted(x);
    expect(store.workspace().boards[x]).toBeUndefined();
    expect(store.workspace().trash?.[x]).toEqual(synced);
  });

  it('a board inside someone else’s share is not said to go to Trash (deleteGoesToTrash)', () => {
    const store = createStore(memoryStorage());
    const root = store.addBoardCard();
    store.openBoard(root);
    const inner = store.addBoardCard();
    store.openBoard(store.getState().boards.home);
    expect(store.deleteGoesToTrash(inner)).toBe(true);
    store.setShares([{ id: 's1', root, boards: [root, inner], owner: false, ownerUid: 'alice', people: [], links: { edit: null, comment: null, view: null, roles: false }, role: 'edit' }], true);
    expect(store.deleteGoesToTrash(inner)).toBe(false);
  });

  it('restoring a version that holds a board in Trash takes it out of Trash', () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    const then = store.workspace();
    store.deleteBoard(x);
    store.restoreVersion(then);
    expect(store.workspace().boards[x]).toBeDefined();
    expect(store.workspace().trash?.[x]).toBeUndefined();
  });

  it('restoring a backup of every board that holds a board in Trash takes it out of Trash', () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    const backup = serializeWorkspace(store.workspace());
    store.deleteBoard(x);
    store.restoreBackup(backup);
    expect(store.workspace().boards[x]).toBeDefined();
    expect(store.workspace().trash?.[x]).toBeUndefined();
  });

  it('deleteBoardSafely saves no version for a board that can’t be deleted (Habits)', async () => {
    const store = createStore(memoryStorage(), (fn) => fn());
    store.setViewportSize({ width: 1000, height: 800 });
    store.setShares([], true);
    store.openHabits();
    store.addHabit('Walk');
    store.openHabits();
    const habits = store.habitsBoard()!;
    const versions = localVersionStore(memoryStorage());
    await deleteBoardSafely(store, versions, habits);
    expect(await versions.list()).toHaveLength(0);
    expect(store.workspace().boards[habits]).toBeDefined();
  });

  it('Restore waits (says loading, changes nothing) until it is known which boards are shared', () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    store.deleteBoard(x);
    store.setShares([], false);
    expect(store.restoreTrashedBoard(x)).toBe('loading');
    expect(store.workspace().trash?.[x]).toBeDefined();
    expect(store.workspace().boards[x]).toBeUndefined();
    store.setShares([], true);
    expect(store.restoreTrashedBoard(x)).toBeUndefined();
    expect(store.workspace().boards[x]).toBeDefined();
  });

  it('restoreBackup keeps current Trash (both single-board and full backups)', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    const otherId = store.addBoardCard();
    store.deleteBoard(subId);
    expect(store.workspace().trash?.[subId]).toBeDefined();

    const backupWs: Workspace = {
      home: 'home',
      boards: {
        home: addCard({ ...createBoard(), name: 'Restored Home' }, createCard('note', 'n1'), { type: 'loose', x: 0, y: 0 }),
        extra: { ...createBoard(), name: 'Extra' },
      },
    };
    store.restoreBackup(serializeWorkspace(backupWs));
    expect(store.workspace().boards.home.name).toBe('Restored Home');
    expect(store.workspace().trash?.[subId]).toBeDefined();
    expect(store.workspace().boards[otherId]).toBeUndefined();
  });

  it('sync carries Trash from another device and uploads Trash changes', async () => {
    vi.useFakeTimers();
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    const remote = fakeRemote();
    const sync = startSync(store, remote.remote, { client: 'c1', onReady: () => {}, onError: () => {} });
    await vi.runAllTimersAsync();

    // Another device sends a workspace with Trash
    const remoteWs = store.workspace();
    const withTrash: Workspace = {
      home: remoteWs.home,
      boards: { [remoteWs.home]: remoteWs.boards[remoteWs.home] },
      trash: {
        [subId]: { board: remoteWs.boards[subId], deletedAt: Date.now(), cards: [] },
      },
    };
    remote.set({ data: serializeWorkspace(withTrash), client: 'c2' });
    expect(store.workspace().trash?.[subId]).toBeDefined();

    // Deleting permanently from Trash on this device uploads the change
    const beforeWrites = remote.written.length;
    store.deleteTrashedBoard(subId);
    vi.advanceTimersByTime(SYNC_DELAY + 50);
    expect(remote.written.length).toBeGreaterThan(beforeWrites);
    expect(readWorkspace(remote.written.at(-1)!.data)!.ws.trash).toBeUndefined();
    sync.stop();
  });

  it('with boards in Trash, opening another board is not a change to upload', async () => {
    vi.useFakeTimers();
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    const other = store.addBoardCard();
    const remote = fakeRemote();
    const onSaveState = vi.fn();
    const sync = startSync(store, remote.remote, { client: 'c1', onReady: () => {}, onError: () => {}, onSaveState });
    await vi.runAllTimersAsync();
    store.deleteBoard(subId);
    await vi.runAllTimersAsync();
    const writes = remote.written.length;
    expect(readWorkspace(remote.written.at(-1)!.data)!.ws.trash?.[subId]).toBeDefined();
    onSaveState.mockClear();

    store.openBoard(other);
    await vi.runAllTimersAsync();
    expect(remote.written.length).toBe(writes);
    expect(onSaveState).not.toHaveBeenCalledWith('saving');
    sync.stop();
  });

  it('restoring after Ctrl+Z brought the deleted board’s card back does not add a second card', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    store.deleteBoard(subId);
    store.undo(); // the card comes back (showing a deleted board)
    store.restoreTrashedBoard(subId);
    const cards = Object.values(store.getState().board.cards).filter((c) => c.kind === 'board' && c.boardId === subId);
    expect(cards).toHaveLength(1);
    expect(store.workspace().boards[subId]).toBeDefined();
  });

  it('account deletion (replaceWorkspace with fresh workspace) clears Trash', () => {
    const store = createStore(memoryStorage());
    const subId = store.addBoardCard();
    store.deleteBoard(subId);
    expect(store.workspace().trash?.[subId]).toBeDefined();

    store.replaceWorkspace(parseWorkspace(null));
    expect(store.workspace().trash).toBeUndefined();
  });
});

describe('Trash and the online size limit (job 376)', () => {
  it('sync says when the boards are over the limit, so the note can point at Trash', async () => {
    vi.useFakeTimers();
    const store = createStore(memoryStorage());
    const remote = fakeRemote();
    const write = remote.remote.write;
    // Refused over the limit, as the server does.
    remote.remote.write = async (next, combine) => (next.data.length > 900_000 ? Promise.reject(new Error('too big')) : write(next, combine));
    const sync = startSync(store, remote.remote, { client: 'c1', onReady: () => {}, onError: () => {} });
    await vi.runAllTimersAsync();
    expect(sync.tooBig()).toBe(false);
    const big = store.addBoardCard();
    store.openBoard(big);
    store.renameBoard('x'.repeat(950_000));
    store.openBoard(store.getState().boards.home);
    store.deleteBoard(big); // in Trash: still counts
    await vi.runAllTimersAsync();
    expect(sync.tooBig()).toBe(true);
    sync.stop();
  });
});

describe('deleting while the safety version is saved (job 376)', () => {
  it('says the board wasn’t deleted when deleting it stopped being allowed meanwhile', async () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    const inner = localVersionStore(memoryStorage());
    const versions = { ...inner, save: async (...args: Parameters<typeof inner.save>) => {
      store.setShares([], false); // a share starts loading while the version is saved
      return inner.save(...args);
    } };
    expect(await deleteBoardSafely(store, versions, x)).toBe(false);
    expect(store.workspace().boards[x]).toBeDefined();
    store.setShares([], true);
    expect(await deleteBoardSafely(store, null, x)).toBe(true);
  });
});

describe('second Gemini review of #378 (job 376)', () => {
  it('a board that became shared while its safety version was saved isn’t deleted only here (deleteBoardSafely reads fresh shares)', async () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    const inner = localVersionStore(memoryStorage());
    const share = { id: 's1', root: x, boards: [x], owner: true, ownerUid: 'me', people: [], links: { edit: null, comment: null, view: null, roles: false }, role: 'edit' as const };
    const versions = { ...inner, save: async (...args: Parameters<typeof inner.save>) => {
      store.setShares([share], true); // shared from another device meanwhile
      return inner.save(...args);
    } };
    expect(await deleteBoardSafely(store, versions, x)).toBe(false);
    expect(store.workspace().boards[x]).toBeDefined();
    expect(store.workspace().trash?.[x]).toBeUndefined();
  });

  it('deleting a board while an old version is previewed takes its card off the open board too', () => {
    const store = createStore(memoryStorage());
    const x = store.addBoardCard();
    store.previewVersion({ id: 'v1', savedAt: 1, boards: 1, cards: 0 } as never, store.getState().board);
    store.deleteBoard(x);
    expect(store.getState().ui.preview).toBeNull();
    expect(Object.values(store.getState().board.cards).some((c) => c.kind === 'board' && c.boardId === x)).toBe(false);
  });

  it('the over-limit reason is the one the failed upload had, not the boards’ size now', async () => {
    vi.useFakeTimers();
    const store = createStore(memoryStorage());
    let refuse = true;
    const remote = fakeRemote();
    const write = remote.remote.write;
    remote.remote.write = async (next, combine) => (refuse ? Promise.reject(new Error('offline')) : write(next, combine));
    const sync = startSync(store, remote.remote, { client: 'c1', onReady: () => {}, onError: () => {} });
    await vi.runAllTimersAsync();
    store.renameBoard('small change');
    await vi.runAllTimersAsync(); // refused for another reason (offline)
    const big = store.addBoardCard();
    store.openBoard(big);
    store.renameBoard('x'.repeat(950_000));
    store.openBoard(store.getState().boards.home);
    expect(sync.tooBig()).toBe(false); // not yet tried at this size
    await vi.runAllTimersAsync(); // refused again, now over the limit
    expect(sync.tooBig()).toBe(true);
    refuse = false;
    store.deleteBoard(big);
    store.deleteTrashedBoard(big);
    await vi.runAllTimersAsync();
    expect(sync.tooBig()).toBe(false);
    sync.stop();
  });
});
