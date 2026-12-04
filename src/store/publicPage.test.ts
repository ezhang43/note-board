import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPublicPage } from '../model/publicPage';
import type { BoardCard, NoteCard } from '../model/types';
import { NO_LINKS, type Person } from './collab';
import { memoryPublicServer, startPublishing } from './publicPage';
import { createStore, type ShareInfo } from './store';
import { SYNC_DELAY } from './sync';
import { deleteBoardSafely } from './versions';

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
