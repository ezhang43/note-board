import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageLike } from '../model/persist';
import { memoryServer, type Person } from './collab';
import { readWorkspace, serializeWorkspace } from '../model/workspace';
import { ownBoardsGuard, startSharing } from './sharing';
import { createStore, type Store } from './store';
import type { RemoteDoc } from './sync';

// A board restored from Trash is the person's own: its card may go back on a shared board, but the
// board never joins the share, where everyone on it could see it (Gemini review, 2026-12-29).

function memoryStorage(): StorageLike {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
const person = (uid: string): Person => ({ uid, name: uid, photo: null });

let server: ReturnType<typeof memoryServer>;
beforeEach(() => {
  vi.useFakeTimers();
  server = memoryServer();
});
afterEach(() => vi.useRealTimers());

async function settle() {
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1000);
}

function device(uid: string, storage = memoryStorage()) {
  const store = createStore(storage, (fn) => fn());
  const sharing = startSharing(store, server.backendFor(person(uid)), { client: `${uid}-${Math.random()}`, storage, onNotice: () => {}, versions: () => null });
  return { store, sharing, storage };
}
type Device = ReturnType<typeof device>;

async function reload(d: Device, uid: string) {
  d.sharing.stop();
  d.store.flush();
  const again = device(uid, d.storage);
  await settle();
  return again;
}

/** Alice shares Trip; Bob joins it. */
async function together() {
  const alice = device('alice');
  await settle();
  const trip = alice.store.newBoard();
  alice.store.renameBoard('Trip');
  const shareId = await alice.sharing.share(trip);
  await settle();
  const bob = device('bob');
  await settle();
  const joined = bob.sharing.join(shareId, server.shares.get(shareId)!.links.edit!);
  await settle();
  await joined;
  return { alice, bob, trip, shareId };
}

const deleteCardFor = (s: Store, on: string, id: string) => {
  s.openBoard(on);
  s.deleteCard(Object.values(s.workspace().boards[on].cards).find((c) => c.kind === 'board' && c.boardId === id)!.id);
};
const opensFrom = (s: Store, on: string, id: string) => Object.values(s.workspace().boards[on].cards).some((c) => c.kind === 'board' && c.boardId === id);

/** Bob's private board "Diary", whose only card is on the shared Trip, is in his Trash. */
async function diaryInTrash() {
  const got = await together();
  const { bob, trip } = got;
  const { home } = bob.store.getState().boards;
  bob.store.openBoard(home);
  const diary = bob.store.addBoardCard();
  bob.store.copySelection();
  bob.store.openBoard(diary);
  bob.store.renameBoard('Diary');
  bob.store.openBoard(trip);
  bob.store.paste();
  deleteCardFor(bob.store, home, diary);
  await settle();
  expect(bob.sharing.isShared(diary)).toBe(false);
  bob.store.deleteBoard(diary);
  await settle();
  return { ...got, home, diary };
}

describe('a private board restored from Trash, whose only card was on a shared board', () => {
  async function staysPrivate(d: Device, { trip, diary, shareId }: { trip: string; diary: string; shareId: string }) {
    expect(d.store.workspace().trash?.[diary]).toBeDefined();
    d.store.restoreTrashedBoard(diary);
    await settle();
    expect(d.store.boardName(diary)).toBe('Diary');
    expect(opensFrom(d.store, trip, diary)).toBe(true);
    expect(d.sharing.isShared(diary)).toBe(false);
    expect(server.shares.get(shareId)!.data).not.toContain('Diary');
  }

  it('stays private after another board was made and the page was reloaded', async () => {
    const got = await diaryInTrash();
    got.bob.store.openBoard(got.home);
    got.bob.store.addBoardCard();
    await settle();
    const again = await reload(got.bob, 'bob');
    await staysPrivate(again, got);
    // And after one more reload, once it is out of Trash.
    const later = await reload(again, 'bob');
    expect(later.sharing.isShared(got.diary)).toBe(false);
    expect(server.shares.get(got.shareId)!.data).not.toContain('Diary');
  });

  it.each(['version', 'backup'] as const)('stays private when a %s brings it back instead', async (how) => {
    const got = await diaryInTrash();
    got.bob.store.openBoard(got.home);
    got.bob.store.addBoardCard();
    await settle();
    const { store, sharing } = await reload(got.bob, 'bob');
    const now = store.workspace();
    const { trash, ...live } = now;
    const old = { ...live, boards: { ...live.boards, [got.diary]: trash![got.diary].board } };
    if (how === 'version') store.restoreVersion(old);
    else store.restoreBackup(serializeWorkspace(old));
    // Its card is put on the shared board again.
    store.openBoard(got.trip);
    const card = trash![got.diary].cards[0].card;
    const b = store.workspace().boards[got.trip];
    store.replaceBoards({ [got.trip]: { ...b, cards: { ...b.cards, [card.id]: card }, order: [...b.order, card.id] } });
    await settle();
    expect(store.boardName(got.diary)).toBe('Diary');
    expect(opensFrom(store, got.trip, got.diary)).toBe(true);
    expect(sharing.isShared(got.diary)).toBe(false);
    expect(server.shares.get(got.shareId)!.data).not.toContain('Diary');
  });

  it('stays private when it was deleted for good, then brought back by a version just before a reload', async () => {
    const got = await diaryInTrash();
    const { store } = got.bob;
    const { trash, ...live } = store.workspace();
    store.deleteTrashedBoard(got.diary);
    store.openBoard(got.home);
    store.addBoardCard();
    await settle();
    store.restoreVersion({ ...live, boards: { ...live.boards, [got.diary]: trash![got.diary].board } });
    server.control.offline = true;
    const b = store.workspace().boards[got.trip];
    const card = trash![got.diary].cards[0].card;
    store.replaceBoards({ [got.trip]: { ...b, cards: { ...b.cards, copied: { ...card, id: 'copied' } }, order: [...b.order, 'copied'] } });
    got.bob.sharing.stop();
    store.flush();
    server.control.offline = false;
    const again = device('bob', got.bob.storage);
    await settle();
    expect(again.store.boardName(got.diary)).toBe('Diary');
    expect(again.sharing.isShared(got.diary)).toBe(false);
    expect(server.shares.get(got.shareId)!.data).not.toContain('Diary');
  });

  it('stays private when restored on another device', async () => {
    const got = await diaryInTrash();
    const phone = device('bob');
    await settle();
    phone.store.replaceWorkspace(got.bob.store.workspace()); // as syncing his own boards does
    await settle();
    await staysPrivate(phone, got);
  });
});

describe('a private board whose only card is on a shared board, on a device that never saw it in Trash', () => {
  /** Bob's phone, open; `send` brings his own boards from online, wired as src/sync/session.ts does. */
  async function openPhone() {
    const phone = device('bob');
    await settle();
    let send: (doc: RemoteDoc | null) => void = () => {};
    const { store, sharing } = phone;
    const guard = ownBoardsGuard(store, { watch: (on) => ((send = on), () => {}), write: () => Promise.resolve() }, sharing.isShared, new Set(), sharing.ownCopy);
    guard.known();
    guard.remote.watch(
      (doc) => {
        const { ws } = readWorkspace(doc!.data)!;
        store.replaceWorkspace({ home: ws.home, boards: { ...store.workspace().boards, ...ws.boards } });
      },
      () => {},
    );
    return { ...phone, arrive: (data: string) => send({ data, client: 'laptop' }) };
  }
  /** His own boards online: all but the shared ones. */
  const ownOnline = (d: Device) => {
    const all = d.store.workspace();
    return serializeWorkspace({ home: all.home, boards: Object.fromEntries(Object.entries(all.boards).filter(([id]) => !d.sharing.isShared(id))) });
  };
  const copyCard = (s: Store, on: string, id: string) => {
    s.openBoard(on);
    s.select(Object.values(s.workspace().boards[on].cards).find((c) => c.kind === 'board' && c.boardId === id)!.id);
    expect(s.copySelection()).toBe(true);
    expect(s.paste()).toBe(true);
  };

  it('stays private when the page is reloaded before the pasted card is sent', async () => {
    const got = await diaryInTrash();
    got.bob.store.restoreTrashedBoard(got.diary);
    await settle();
    const phone = await openPhone();
    phone.arrive(ownOnline(got.bob));
    await settle();
    server.control.offline = true;
    copyCard(phone.store, got.trip, got.diary);
    phone.sharing.stop();
    phone.store.flush();
    server.control.offline = false;
    const again = device('bob', phone.storage);
    await settle();
    expect(again.store.boardName(got.diary)).toBe('Diary');
    expect(again.sharing.isShared(got.diary)).toBe(false);
    expect(server.shares.get(got.shareId)!.data).not.toContain('Diary');
  });

  it.each([false, true])('stays private when that card is copied and pasted there (phone already open: %s)', async (open) => {
    const got = await diaryInTrash();
    const phone = await openPhone();
    if (open) phone.arrive(ownOnline(got.bob)); // Diary isn't in it yet
    got.bob.store.restoreTrashedBoard(got.diary);
    await settle();
    phone.arrive(ownOnline(got.bob));
    await settle();
    expect(phone.store.boardName(got.diary)).toBe('Diary');
    copyCard(phone.store, got.trip, got.diary);
    await settle();
    expect(phone.sharing.isShared(got.trip)).toBe(true);
    expect(phone.sharing.isShared(got.diary)).toBe(false);
    expect(server.shares.get(got.shareId)!.data).not.toContain('Diary');
  });
});

describe('a board deleted from inside a board this person shares', () => {
  it.each([false, true])('comes back from Trash as a private board (page reloaded meanwhile: %s)', async (reloaded) => {
    const { alice, trip, shareId } = await together();
    alice.store.openBoard(trip);
    const inside = alice.store.addBoardCard();
    alice.store.openBoard(inside);
    alice.store.renameBoard('Packing');
    await settle();
    expect(server.shares.get(shareId)!.data).toContain('Packing');
    alice.store.deleteBoard(inside);
    await settle();
    expect(server.shares.get(shareId)!.data).not.toContain('Packing');
    const d = reloaded ? await reload(alice, 'alice') : alice;
    d.store.restoreTrashedBoard(inside);
    await settle();
    expect(d.store.boardName(inside)).toBe('Packing');
    expect(d.sharing.isShared(inside)).toBe(false);
    expect(server.shares.get(shareId)!.data).not.toContain('Packing');
  });
});
