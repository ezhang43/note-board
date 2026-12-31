import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clonePublicBoard, readPublicPage } from '../model/publicPage';
import type { BoardCard, NoteCard } from '../model/types';
import { NO_LINKS, type Person } from './collab';
import { serializeWorkspace } from '../model/workspace';
import { GONE_WAIT, memoryPublicServer, startPublishing, TRASH_WAIT } from './publicPage';
import { createStore, type ShareInfo } from './store';
import { startSync, SYNC_DELAY, type RemoteDoc } from './sync';
import { deleteBoardSafely, restoreFromBackup } from './versions';

const alice: Person = { uid: 'alice', name: 'Alice', photo: null };
const bob: Person = { uid: 'bob', name: 'Bob', photo: null };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function makeStore() {
  const s = createStore(null, (fn) => fn());
  s.setViewportSize({ width: 1000, height: 800 });
  return s;
}

describe('publishing and unpublishing boards', () => {
  it('publishes a board, streams live edits to a signed-out reader, and revokes access on unpublish', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const boardId = store.newBoard();
    store.renameBoard('Trip Plan');
    store.addCard('note');
    const noteId = store.getState().ui.selection[0];
    store.setNoteText(noteId, 'Pack tent');

    const pub = startPublishing(store, server.backendFor(alice));
    const pid = await pub.publish(boardId);

    expect(store.getState().ui.published[boardId]).toBe(pid);
    expect(pub.link(boardId, 'http://localhost:5173/')).toBe(`http://localhost:5173/p/?id=${pid}`);

    // Signed-out reader watches the public page and receives the board.
    const seen: (string | null)[] = [];
    const errors: string[] = [];
    const stopRead = server.reader.watchPublic(
      pid,
      (doc) => seen.push(doc?.data ?? null),
      (e) => errors.push((e as { code?: string })?.code ?? 'unknown'),
    );
    expect(seen).toHaveLength(1);
    const first = readPublicPage(seen[0]);
    expect(first?.board.name).toBe('Trip Plan');
    expect((first?.board.cards[noteId] as NoteCard).text).toBe('Pack tent');

    // Owner edits the board: reader gets the live update after SYNC_DELAY.
    store.setNoteText(noteId, 'Pack tent and stove');
    vi.advanceTimersByTime(SYNC_DELAY + 10);
    await vi.runAllTimersAsync();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const updated = readPublicPage(seen.at(-1) ?? null);
    expect((updated?.board.cards[noteId] as NoteCard).text).toBe('Pack tent and stove');

    // Owner unpublishes: state clears and reader is immediately refused.
    await pub.unpublish(boardId);
    expect(store.getState().ui.published[boardId]).toBeUndefined();
    expect(pub.link(boardId, 'http://localhost:5173/')).toBeNull();
    expect(errors).toContain('permission-denied');

    // A fresh signed-out reader after unpublish is also refused (mutation guard).
    const afterErrors: string[] = [];
    const stopAfter = server.reader.watchPublic(
      pid,
      () => {},
      (e) => afterErrors.push((e as { code?: string })?.code ?? 'unknown'),
    );
    expect(afterErrors).toContain('permission-denied');

    // Old pid is tombstoned and can never be reused (neither by owner nor by anyone else); republishing generates a new pid.
    await expect(server.backendFor(alice).publish(boardId, pid, '{}')).rejects.toThrow();
    await expect(server.backendFor(bob).publish(boardId, pid, '{}')).rejects.toThrow();
    const pid2 = await pub.publish(boardId);
    expect(pid2).not.toBe(pid);

    stopRead();
    stopAfter();
    pub.stop();
  });

  it('keeps sub-boards private unless published themselves, and removes their link on unpublish', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const parentId = store.newBoard();
    store.renameBoard('Parent');
    const subId = store.addBoardCard();
    store.openBoard(subId);
    store.renameBoard('Secret Sub');
    store.addCard('note');
    store.setNoteText(store.getState().ui.selection[0], 'Secret contents');
    store.openBoard(parentId);
    const cardId = Object.values(store.getState().board.cards).find((c) => c.kind === 'board')!.id;

    const pub = startPublishing(store, server.backendFor(alice));
    const parentPid = await pub.publish(parentId);

    let latestRaw: string | null = null;
    const stop = server.reader.watchPublic(
      parentPid,
      (doc) => {
        latestRaw = doc?.data ?? null;
      },
      () => {},
    );

    // Sub-board is NOT published: neither its name, id, nor contents appear in parent's public payload.
    expect(latestRaw).not.toContain('Secret Sub');
    expect(latestRaw).not.toContain('Secret contents');
    expect(latestRaw).not.toContain(subId);
    const p1 = readPublicPage(latestRaw);
    expect((p1?.board.cards[cardId] as BoardCard).boardId).toBe('');
    expect(p1?.subBoards).toEqual({});

    // Publishing the sub-board updates the parent's public payload with the sub-board's link & name.
    const subPid = await pub.publish(subId);
    await vi.runAllTimersAsync();
    const p2 = readPublicPage(latestRaw);
    expect(p2?.subBoards[cardId]).toEqual({ pid: subPid, name: 'Secret Sub' });

    // Unpublishing the sub-board immediately removes it from the parent's payload too.
    await pub.unpublish(subId);
    await vi.runAllTimersAsync();
    expect(latestRaw).not.toContain('Secret Sub');
    expect(latestRaw).not.toContain(subPid);
    const p3 = readPublicPage(latestRaw);
    expect(p3?.subBoards).toEqual({});

    stop();
    pub.stop();
  });

  it('refuses publishing or unpublishing by someone who does not own the board', async () => {
    const server = memoryPublicServer((fn) => fn());
    const aliceStore = makeStore();
    const boardId = aliceStore.newBoard();
    aliceStore.renameBoard('Alice Board');
    const alicePub = startPublishing(aliceStore, server.backendFor(alice));
    const pid = await alicePub.publish(boardId);

    // Server refuses update or unpublish from Bob.
    await expect(server.backendFor(bob).updatePublished(pid, '{}')).rejects.toThrow();
    await expect(server.backendFor(bob).unpublish(boardId, pid)).rejects.toThrow();

    // Store-level publishing refuses a board shared with Bob (owner: false).
    const bobStore = makeStore();
    const sharedId = bobStore.newBoard();
    const share: ShareInfo = {
      id: 's1',
      root: sharedId,
      boards: [sharedId],
      owner: false,
      ownerUid: 'alice',
      people: [],
      links: NO_LINKS,
      role: 'edit',
    };
    bobStore.setShares([share], true);
    const bobPub = startPublishing(bobStore, server.backendFor(bob));
    await expect(bobPub.publish(sharedId)).rejects.toThrow();

    alicePub.stop();
    bobPub.stop();
  });

  it('unpublishes a board automatically when it is deleted', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const boardId = store.newBoard();
    store.renameBoard('Temp');
    const pub = startPublishing(store, server.backendFor(alice));
    const pid = await pub.publish(boardId);

    const deleted = await deleteBoardSafely(store, null, boardId, null, Date.now, pub);
    expect(deleted).toBe(true);
    expect(store.getState().ui.published[boardId]).toBeUndefined();

    const errors: string[] = [];
    const stop = server.reader.watchPublic(
      pid,
      () => {},
      (e) => errors.push((e as { code?: string })?.code ?? 'unknown'),
    );
    expect(errors).toContain('permission-denied');
    stop();
    pub.stop();
  });

  it('waits until the published list has loaded before allowing publish, and a second device reuses the existing pid instead of creating an orphan page', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store1 = makeStore();
    const boardId = store1.newBoard();
    store1.renameBoard('Shared Home');

    // Simulate a backend whose initial watchMyPublished snapshot has not arrived yet.
    let deliverSnapshot: ((entries: { boardId: string; pid: string }[]) => void) | null = null;
    const rawBackend = server.backendFor(alice);
    const delayedBackend = {
      ...rawBackend,
      watchMyPublished(onChange: (entries: { boardId: string; pid: string }[]) => void) {
        deliverSnapshot = onChange;
        return () => {};
      },
    };
    const pub1 = startPublishing(store1, delayedBackend);
    expect(store1.getState().ui.publishedKnown).toBe(false);
    await expect(pub1.publish(boardId)).rejects.toThrow();

    // Once the first snapshot arrives, publish works.
    deliverSnapshot!([]);
    expect(store1.getState().ui.publishedKnown).toBe(true);
    const pid1 = await pub1.publish(boardId);
    expect(server.docs.size).toBe(1);

    // Second device with a stale snapshot tries to publish the same boardId: must reuse pid1 and not create a second doc.
    const store2 = makeStore();
    store2.replaceWorkspace(store1.workspace());
    const staleBackend = {
      ...rawBackend,
      watchMyPublished(onChange: (entries: { boardId: string; pid: string }[]) => void) {
        onChange([]); // stale empty snapshot
        return () => {};
      },
    };
    const pub2 = startPublishing(store2, staleBackend);
    const pid2 = await pub2.publish(boardId);
    expect(pid2).toBe(pid1);
    expect(server.docs.size).toBe(1);

    pub1.stop();
    pub2.stop();
  });

  it('automatically unpublishes a board deleted directly from the store (Trash) or via remote shareDeleted, and restoring from Trash does not republish it', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const b1 = store.newBoard();
    store.renameBoard('Direct Delete');
    const b2 = store.newBoard();
    store.renameBoard('Remote Share Delete');
    const pub = startPublishing(store, server.backendFor(alice));

    const pid1 = await pub.publish(b1);
    const pid2 = await pub.publish(b2);

    // 1. Delete b1 directly through store.deleteBoard (moves to Trash), bypassing deleteBoardSafely.
    store.deleteBoard(b1);
    await vi.runAllTimersAsync();
    expect(store.getState().ui.published[b1]).toBeUndefined();
    const err1: string[] = [];
    const stop1 = server.reader.watchPublic(pid1, () => {}, (e) => err1.push((e as { code?: string })?.code ?? ''));
    expect(err1).toContain('permission-denied');
    stop1();

    // Restoring b1 from Trash must NOT republish it.
    store.restoreTrashedBoard(b1);
    await vi.runAllTimersAsync();
    expect(store.getState().ui.published[b1]).toBeUndefined();

    // 2. Remote shareDeleted removes b2 from ws.boards -> sweep unpublishes pid2.
    store.shareDeleted(b2);
    await vi.runAllTimersAsync();
    expect(store.getState().ui.published[b2]).toBeUndefined();
    const err2: string[] = [];
    const stop2 = server.reader.watchPublic(pid2, () => {}, (e) => err2.push((e as { code?: string })?.code ?? ''));
    expect(err2).toContain('permission-denied');
    stop2();

    pub.stop();
  });

  it('sweeps a board deleted before the published list arrived, without sweeping before own boards are ready', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const b1 = store.newBoard();
    const b2 = store.newBoard();
    // Seed both boards as published on the server before this device loads its published list.
    const pid1 = 'pub1111111111111111111111';
    const pid2 = 'pub2222222222222222222222';
    await server.backendFor(alice).publish(b1, pid1, '{}');
    await server.backendFor(alice).publish(b2, pid2, '{}');
    // Delete b1 locally before the published list arrives; keep b2.
    store.deleteBoard(b1);

    // Start with waitForBoards: true (simulating sign-in before Firestore own boards arrive).
    const pub = startPublishing(store, server.backendFor(alice), { waitForBoards: true });
    await vi.runAllTimersAsync();
    // Neither should be unpublished before boardsReady() is signalled.
    expect(server.docs.has(pid1)).toBe(true);
    expect(server.docs.has(pid2)).toBe(true);

    // Once own boards are ready, b1 (missing from ws.boards) is swept and unpublished; b2 stays published!
    pub.boardsReady();
    await vi.runAllTimersAsync();
    expect(server.docs.has(pid1)).toBe(false);
    expect(server.docs.has(pid2)).toBe(true);

    pub.stop();
  });

  it('deleting a published board while offline does not hang, and unpublishes once back online', async () => {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const boardId = store.newBoard();
    store.renameBoard('Offline Delete');
    const pub = startPublishing(store, server.backendFor(alice));
    const pid = await pub.publish(boardId);

    // Go offline: deleteBoardSafely must resolve immediately and move the board to Trash.
    server.control.offline = true;
    const deleted = await deleteBoardSafely(store, null, boardId, null, Date.now, pub);
    expect(deleted).toBe(true);
    expect(store.workspace().boards[boardId]).toBeUndefined();
    expect(store.workspace().trash?.[boardId]).toBeDefined();
    // Still live on server while offline.
    expect(server.docs.has(pid)).toBe(true);

    // Back online: retry() sweeps the deleted board and unpublishes it.
    server.control.offline = false;
    pub.retry();
    await vi.runAllTimersAsync();
    expect(server.docs.has(pid)).toBe(false);
    expect(store.getState().ui.published[boardId]).toBeUndefined();

    pub.stop();
  });
});

// Review of 2026-12-29: a page taken down is gone for good (its link can never be used again), so it may only go
// when its board is really gone, never because this device hasn't got the board yet.
describe('a published page is never taken down by mistake', () => {
  /** Whether someone without a sign-in can still open the page. */
  const live = (server: ReturnType<typeof memoryPublicServer>, pid: string) => server.docs.has(pid);
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  /** Alice's first device, with a board "Trip" published from it. */
  async function firstDevice() {
    const server = memoryPublicServer((fn) => fn());
    const store = makeStore();
    const before = serializeWorkspace(store.workspace());
    const id = store.newBoard();
    store.renameBoard('Trip');
    const pub = startPublishing(store, server.backendFor(alice));
    const pid = await pub.publish(id);
    return { server, store, id, pid, pub, before, after: serializeWorkspace(store.workspace()) };
  }
  /** A second device of hers, with its own boards arriving from `say`. */
  function secondDevice(server: ReturnType<typeof memoryPublicServer>) {
    const store = makeStore();
    const pub = startPublishing(store, server.backendFor(alice), { waitForBoards: true });
    let say: (doc: RemoteDoc | null) => void = () => {};
    const remote = { watch: (on: typeof say) => ((say = on), () => {}), write: () => Promise.resolve() };
    startSync(store, remote, { client: 'second', onReady: () => {}, onError: () => {}, onFresh: () => pub.boardsReady() });
    return { store, pub, say: (doc: RemoteDoc | null) => say(doc) };
  }

  it('a second device opened from its older offline copy leaves it alone, however long it is offline', async () => {
    const a = await firstDevice();
    const b = secondDevice(a.server);
    b.say({ data: a.before, client: 'first', cached: true });
    await wait(GONE_WAIT * 3);
    expect(live(a.server, a.pid)).toBe(true);
    b.say({ data: a.after, client: 'first' });
    await wait(GONE_WAIT * 3);
    expect(b.store.workspace().boards[a.id]?.name).toBe('Trip');
    expect(live(a.server, a.pid)).toBe(true);
  });

  it('a second device already open leaves it alone while the new board is still on its way', async () => {
    const server = memoryPublicServer((fn) => fn());
    const b = secondDevice(server);
    const store = makeStore();
    b.say({ data: serializeWorkspace(store.workspace()), client: 'first' });
    const id = store.newBoard();
    store.renameBoard('Trip');
    const pid = await startPublishing(store, server.backendFor(alice)).publish(id); // online at once; the board itself follows
    await wait(GONE_WAIT - 1000);
    expect(live(server, pid)).toBe(true);
    b.say({ data: serializeWorkspace(store.workspace()), client: 'first' });
    await wait(GONE_WAIT * 3);
    expect(live(server, pid)).toBe(true);
  });

  it('a board in Trash is known to be deleted, so its page goes after a short wait, on whichever device is open', async () => {
    const a = await firstDevice();
    const b = secondDevice(a.server);
    b.say({ data: a.after, client: 'first' });
    a.pub.stop();
    a.store.deleteBoard(a.id); // deleted without this page's help, as the Claude connector does
    b.say({ data: serializeWorkspace(a.store.workspace()), client: 'connector' });
    expect(b.store.workspace().trash?.[a.id]).toBeDefined();
    await wait(TRASH_WAIT - 1000);
    expect(live(a.server, a.pid)).toBe(true);
    await wait(2000);
    expect(live(a.server, a.pid)).toBe(false);
  });

  it('a board deleted straight here (not through the Boards menu) goes after the short wait too', async () => {
    const a = await firstDevice();
    a.store.deleteBoard(a.id);
    await wait(TRASH_WAIT + 1000);
    expect(live(a.server, a.pid)).toBe(false);
  });

  it('a board gone without being in Trash takes its page down after the long wait, which starts again if it comes back', async () => {
    const a = await firstDevice();
    const b = secondDevice(a.server);
    b.say({ data: a.after, client: 'first', saves: { first: 1 } });
    b.say({ data: a.before, client: 'first', saves: { first: 2 } });
    expect(b.store.workspace().boards[a.id]).toBeUndefined();
    a.pub.stop();
    await wait(GONE_WAIT - 1000);
    b.say({ data: a.after, client: 'first', saves: { first: 3 } });
    await wait(5000);
    b.say({ data: a.before, client: 'first', saves: { first: 4 } });
    await wait(GONE_WAIT - 1000);
    expect(live(a.server, a.pid)).toBe(true);
    await wait(2000);
    expect(live(a.server, a.pid)).toBe(false);
  });

  it('restoring a backup of every board takes down the pages of the boards it removes at once, and no others', async () => {
    const a = await firstDevice();
    const kept = a.store.newBoard();
    a.store.renameBoard('Kept');
    const keptPid = await a.pub.publish(kept);
    const inShare = a.store.newBoard();
    a.store.renameBoard('Ours');
    const inSharePid = await a.pub.publish(inShare);
    sharedBoard(a.store, inShare); // it goes on living in its share, whatever the backup holds
    const ws = a.store.workspace();
    const backup = serializeWorkspace({ home: ws.home, boards: { [ws.home]: ws.boards[ws.home], [kept]: ws.boards[kept] } });
    await restoreFromBackup(a.store, null, backup, Date.now, a.pub);
    await wait(0);
    expect(a.store.workspace().boards[a.id]).toBeUndefined();
    expect(live(a.server, a.pid)).toBe(false);
    expect(live(a.server, keptPid)).toBe(true);
    expect(live(a.server, inSharePid)).toBe(true);
  });

  // Gemini's review of 2026-12-29: a computer that slept, or a newer copy still held back, may only seem to have lost the board.
  describe('the server is asked first', () => {
    /** Alice's page "Trip", and a device of hers that hasn't got the board; `online` is what the server answers. */
    async function without(online: () => Promise<boolean>) {
      const a = await firstDevice();
      a.pub.stop();
      const store = makeStore();
      const stillOnline = vi.fn(online);
      const pub = startPublishing(store, { ...a.server.backendFor(alice), stillOnline });
      return { ...a, store, pub, stillOnline };
    }

    it('a board the server still has keeps its page', async () => {
      const d = await without(async () => true);
      await wait(GONE_WAIT * 3);
      expect(d.stillOnline).toHaveBeenCalledWith(d.id);
      expect(live(d.server, d.pid)).toBe(true);
    });

    it('with no connection the page stays, and it goes once the server says the board is gone', async () => {
      let online: () => Promise<boolean> = () => Promise.reject(new Error('offline'));
      const d = await without(() => online());
      await wait(GONE_WAIT * 3);
      expect(d.stillOnline).toHaveBeenCalled();
      expect(live(d.server, d.pid)).toBe(true);
      online = async () => false;
      d.pub.retry(); // the connection is back
      await wait(GONE_WAIT + 1000);
      expect(live(d.server, d.pid)).toBe(false);
    });

    it('a board that arrives while the server is asked keeps its page', async () => {
      let answer: (there: boolean) => void = () => {};
      const d = await without(() => new Promise((done) => (answer = done)));
      await wait(GONE_WAIT + 1000);
      expect(d.stillOnline).toHaveBeenCalled();
      const ws = d.store.workspace();
      d.store.replaceWorkspace({ ...ws, boards: { ...ws.boards, [d.id]: ws.boards[ws.home] } });
      answer(false);
      await wait(1000);
      expect(live(d.server, d.pid)).toBe(true);
    });
  });

  it('a board found in Trash after it went missing only waits the short time', async () => {
    const a = await firstDevice();
    const b = secondDevice(a.server);
    b.say({ data: a.after, client: 'first', saves: { first: 1 } });
    b.say({ data: a.before, client: 'first', saves: { first: 2 } });
    a.pub.stop();
    await wait(60_000);
    a.store.deleteBoard(a.id);
    b.say({ data: serializeWorkspace(a.store.workspace()), client: 'first', saves: { first: 3 } });
    expect(b.store.workspace().trash?.[a.id]).toBeDefined();
    await wait(TRASH_WAIT + 1000);
    expect(live(a.server, a.pid)).toBe(false);
  });

  it('a page published again under a new link while its board is missing gets its own wait', async () => {
    const a = await firstDevice();
    a.pub.stop();
    const store = makeStore();
    let tell: (entries: { boardId: string; pid: string }[]) => void = () => {};
    startPublishing(store, { ...a.server.backendFor(alice), watchMyPublished: (on) => ((tell = on), () => {}) });
    tell([{ boardId: a.id, pid: a.pid }]);
    await wait(GONE_WAIT - 1000);
    const other = a.server.backendFor(alice);
    await other.unpublish(a.id, a.pid);
    const pid = 'second1234567890abcdefgh';
    await other.publish(a.id, pid, '{}');
    tell([{ boardId: a.id, pid }]); // both changes at once
    await wait(GONE_WAIT - 1000);
    expect(live(a.server, pid)).toBe(true);
    await wait(2000);
    expect(live(a.server, pid)).toBe(false);
  });

  /** A board of Alice's shared with others, and what deleting the share does. */
  const sharedBoard = (store: ReturnType<typeof makeStore>, id: string) =>
    store.setShares([{ id: 's1', root: id, boards: [id], owner: true, ownerUid: 'alice', role: 'edit', links: NO_LINKS, people: [] }], true);

  it('a shared board that couldn’t be deleted keeps its page', async () => {
    const a = await firstDevice();
    sharedBoard(a.store, a.id);
    const sharing = { deleteShare: () => Promise.reject(new Error('offline')) };
    await expect(deleteBoardSafely(a.store, null, a.id, sharing as never, Date.now, a.pub)).rejects.toThrow('offline');
    await wait(GONE_WAIT * 3);
    expect(a.store.workspace().boards[a.id]).toBeDefined();
    expect(live(a.server, a.pid)).toBe(true);
  });

  it('a shared board that is deleted takes its page down at once, and not before it is gone', async () => {
    const a = await firstDevice();
    sharedBoard(a.store, a.id);
    let duringDelete: boolean | null = null;
    const sharing = {
      deleteShare: async () => {
        await Promise.resolve();
        duringDelete = live(a.server, a.pid);
        a.store.setShares([], true);
        a.store.shareDeleted(a.id);
      },
    };
    expect(await deleteBoardSafely(a.store, null, a.id, sharing as never, Date.now, a.pub)).toBe(true);
    await wait(0);
    expect(duringDelete).toBe(true);
    expect(live(a.server, a.pid)).toBe(false);
  });
});

describe('public view store lock', () => {
  it('never allows editing in public view, and clearPublicBoard removes board contents', () => {
    const s = makeStore();
    s.addCard('note');
    const noteId = s.getState().ui.selection[0];
    s.setNoteText(noteId, 'Published note');
    s.addCard('todo');
    const todoId = s.getState().ui.selection[0];
    s.focusFirstItem(todoId);
    const todo = s.getState().board.cards[todoId];
    const itemId = todo.kind === 'todo' ? todo.items[0]?.id : undefined;
    const snapshot = s.getState().board;

    const viewer = makeStore();
    viewer.setPublicBoard(snapshot, {});
    expect(viewer.viewOnly()).toBe(true);
    expect(viewer.getState().ui.publicView).toBe(true);

    const before = viewer.getState().board;
    viewer.setNoteText(noteId, 'Hacked');
    viewer.setCardTitle(todoId, 'Hacked');
    viewer.addCard('note');
    viewer.addColumn();
    viewer.select(noteId);
    viewer.deleteSelection();
    viewer.deleteCard(noteId);
    if (itemId) viewer.toggleItem(todoId, itemId);
    viewer.cleanUp();
    viewer.toggleCollapsed(noteId);
    viewer.toggleAllCollapsed();
    viewer.nudgeSelection(40, 0);
    viewer.recolourSelection('butter');
    viewer.formatBoxes([{ cardId: noteId }], 'bold');
    viewer.copySelection();
    viewer.paste();
    viewer.duplicate();
    viewer.importFile('# Hacked\n', 'x.md');
    viewer.toggleSnap();
    viewer.renameBoard('Hacked');
    viewer.undo();
    viewer.redo();
    vi.runAllTimers();

    expect(viewer.getState().board).toBe(before);

    // Clearing the public board (on unpublish) removes all cards from state.
    viewer.clearPublicBoard();
    expect(Object.keys(viewer.getState().board.cards)).toHaveLength(0);
    expect(viewer.getState().ui.publicView).toBe(true);
  });
});

describe('allowCopy opt-in toggle and multi-device hydration', () => {
  it('defaults allowCopy off, toggles live on published/{pid}, preserves allowCopy across a second device’s edits, and clones privately via addBoardFromCopy', async () => {
    const server = memoryPublicServer((fn) => fn());
    const aliceStore = makeStore();
    aliceStore.renameBoard('Template Roadmap');
    aliceStore.addCard('note');
    const noteId = aliceStore.getState().ui.selection[0];
    aliceStore.setNoteText(noteId, 'Step 1');
    const boardId = aliceStore.getState().boards.open;

    const pub1 = startPublishing(aliceStore, server.backendFor(alice));
    const pid = await pub1.publish(boardId);
    expect(pub1.allowCopyOf(boardId)).toBe(false);
    expect(aliceStore.getState().ui.publishedAllowCopy[boardId]).toBeFalsy();
    expect(readPublicPage(server.docs.get(pid)!.data)!.allowCopy).toBeUndefined();

    // Turning allowCopy ON updates published/{pid} immediately and keeps it on subsequent board edits.
    await pub1.setAllowCopy(boardId, true);
    expect(pub1.allowCopyOf(boardId)).toBe(true);
    expect(aliceStore.getState().ui.publishedAllowCopy[boardId]).toBe(true);
    expect(readPublicPage(server.docs.get(pid)!.data)!.allowCopy).toBe(true);

    aliceStore.setNoteText(noteId, 'Step 1 updated');
    vi.advanceTimersByTime(SYNC_DELAY + 50);
    expect(readPublicPage(server.docs.get(pid)!.data)!.allowCopy).toBe(true);

    // A second device for Alice hydrates allowCopy: true from published/{pid} instead of overwriting it back to false.
    const aliceStore2 = makeStore();
    aliceStore2.replaceWorkspace(aliceStore.workspace());
    const pub2 = startPublishing(aliceStore2, server.backendFor(alice));
    await Promise.resolve();
    await Promise.resolve();
    expect(pub2.allowCopyOf(boardId)).toBe(true);
    expect(aliceStore2.getState().ui.publishedAllowCopy[boardId]).toBe(true);

    // Bug #1 regression: both devices open with allowCopy=true; Device 2 turns copying OFF, then Device 1 edits the board.
    // Device 1's content update MUST preserve the server's allowCopy=false instead of silently turning copying back ON.
    await pub2.setAllowCopy(boardId, false);
    expect(readPublicPage(server.docs.get(pid)!.data)!.allowCopy).toBeUndefined();
    aliceStore.setNoteText(noteId, 'Edited on device 1 after device 2 turned copying off');
    vi.advanceTimersByTime(SYNC_DELAY + 50);
    await Promise.resolve();
    const afterDev1Edit = readPublicPage(server.docs.get(pid)!.data)!;
    expect((afterDev1Edit.board.cards[noteId] as { text: string }).text).toBe('Edited on device 1 after device 2 turned copying off');
    expect(afterDev1Edit.allowCopy).toBeUndefined();

    // Bug #5 regression: a failed offline toggle restores the previous flag AND keeps pending board edits scheduled for retry.
    aliceStore.setNoteText(noteId, 'Pending edit before offline toggle');
    server.control.offline = true;
    await expect(pub1.setAllowCopy(boardId, true)).rejects.toThrow();
    expect(pub1.allowCopyOf(boardId)).toBe(false);
    server.control.offline = false;
    pub1.retry();
    await Promise.resolve();
    expect((readPublicPage(server.docs.get(pid)!.data)!.board.cards[noteId] as { text: string }).text).toBe('Pending edit before offline toggle');
    pub2.stop();

    // Turning allowCopy ON and copying into Bob's private store creates an independent editable board.
    await pub1.setAllowCopy(boardId, true);
    const payload = readPublicPage(server.docs.get(pid)!.data)!;
    const bobStore = makeStore();
    const bobHome = bobStore.getState().boards.open;
    const newId = bobStore.addBoardFromCopy(clonePublicBoard(payload.board));
    expect(newId).not.toBe(bobHome);
    expect(bobStore.getState().boards.open).toBe(newId);
    expect(bobStore.getState().board.name).toBe('Template Roadmap');
    const copiedNoteId = Object.keys(bobStore.getState().board.cards)[0];
    expect(copiedNoteId).not.toBe(noteId);
    bobStore.setNoteText(copiedNoteId, 'Bob’s private edit');
    // Alice's board and public snapshot are completely untouched.
    expect((aliceStore.getState().board.cards[noteId] as { text: string }).text).toBe('Pending edit before offline toggle');

    pub1.stop();
  });
});
