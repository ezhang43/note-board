import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_KEY, serializeBoard, type StorageLike } from '../model/persist';
import * as B from '../model/board';
import { createBoardCard } from '../model/cards';
import { readShare, serializeShare } from '../model/sharing';
import type { Board, NoteCard } from '../model/types';
import { asVersion, readWorkspace, serializeWorkspace, WORKSPACE_VERSION } from '../model/workspace';
import { memoryServer, type Person, type ShareDoc } from './collab';
import { boardsInKeptShares, ownBoardsGuard, sharesKey, startSharing } from './sharing';
import { startSync, SYNC_DELAY as SYNC_DELAY_MS, type Remote, type RemoteDoc } from './sync';
import { createStore, type Store } from './store';
import { deleteBoardSafely, localVersionStore, type VersionStore } from './versions';

// Sharing a board and editing it together (owner request, 2026-10-05), with a pretend server.

function memoryStorage(): StorageLike & { data: Map<string, string>; length: number; key(i: number): string | null } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    get length() {
      return data.size;
    },
    key: (i) => [...data.keys()][i] ?? null,
  };
}

const person = (uid: string): Person => ({ uid, name: uid[0].toUpperCase() + uid.slice(1), photo: null });

let server: ReturnType<typeof memoryServer>;
beforeEach(() => {
  vi.useFakeTimers();
  server = memoryServer();
});
afterEach(() => vi.useRealTimers());

/** Lets uploads, the pretend network and debounces all run. */
async function settle() {
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(1000);
}

function device(uid: string, storage = memoryStorage(), versions: VersionStore | null = null) {
  const store = createStore(storage, (fn) => fn());
  const notices: string[] = [];
  const sharing = startSharing(store, server.backendFor(person(uid)), { client: `${uid}-page-${Math.random()}`, storage, onNotice: (t) => notices.push(t), versions: () => versions });
  return { store, sharing, storage, notices };
}

/** Alice makes a board "Trip" with a note and a sub-board inside, then shares it. */
async function aliceShares() {
  const alice = device('alice');
  await settle();
  const trip = alice.store.newBoard();
  alice.store.renameBoard('Trip');
  alice.store.addCard('note');
  const sub = alice.store.addBoardCard();
  const shareId = await alice.sharing.share(trip);
  await settle();
  return { alice, trip, sub, shareId };
}

const notes = (s: Store, boardId: string) => {
  const b = s.workspace().boards[boardId];
  return Object.values(b?.cards ?? {}).filter((c): c is NoteCard => c.kind === 'note');
};
const shareInfo = (s: Store) => s.getState().ui.shares;

describe('sharing a board', () => {
  it('puts the board and the boards inside it online, apart from the owner’s other boards', async () => {
    const { alice, trip, sub, shareId } = await aliceShares();
    expect(server.shares.get(shareId)?.root).toBe(trip);
    expect(alice.sharing.isShared(trip)).toBe(true);
    expect(alice.sharing.isShared(sub)).toBe(true);
    expect(alice.sharing.isShared(alice.store.workspace().home)).toBe(false);
    expect(shareInfo(alice.store)).toMatchObject([{ id: shareId, root: trip, owner: true }]);
    expect(shareInfo(alice.store)[0].boards.sort()).toEqual([sub, trip].sort());
  });

  it('the home board can’t be shared', async () => {
    const alice = device('alice');
    await settle();
    await expect(alice.sharing.share(alice.store.workspace().home)).rejects.toThrow();
  });

  it('someone with the link gets the board and the boards inside it', async () => {
    const { alice, trip, sub, shareId } = await aliceShares();
    const bob = device('bob');
    await settle();
    const link = alice.sharing.link(shareId, 'https://x.test/note-board/')!;
    const key = new URL(link).searchParams.get('join')!.split('.')[1];
    const joined = bob.sharing.join(shareId, key);
    await settle();
    const root = await joined;
    expect(root).toBe(trip);
    expect(bob.store.workspace().boards[trip].name).toBe('Trip');
    expect(bob.store.workspace().boards[sub]).toBeDefined();
    expect(shareInfo(bob.store)).toMatchObject([{ id: shareId, owner: false }]);
    expect(shareInfo(alice.store)[0].people.map((p) => p.name)).toEqual(['Alice', 'Bob']);
  });

  it('a wrong or turned-off link is refused', async () => {
    const { alice, shareId } = await aliceShares();
    const bob = device('bob');
    await expect(bob.sharing.join(shareId, 'wrongkey')).rejects.toThrow();
    const key = server.shares.get(shareId)!.links.edit!;
    await alice.sharing.linksOff(shareId);
    await expect(bob.sharing.join(shareId, key)).rejects.toThrow();
    await alice.sharing.makeLink(shareId, 'edit');
    expect(server.shares.get(shareId)!.links.edit).not.toBe(key);
  });
});

describe('after stopping (signed out, another person)', () => {
  it('a shared-board upload that finishes afterwards isn’t reported (job 172)', async () => {
    const { alice } = await aliceShares();
    alice.sharing.stop();
    const store = alice.store;
    const onSaveState = vi.fn();
    const sharing = startSharing(store, server.backendFor(person('alice')), { client: 'alice-again', storage: alice.storage, onSaveState, versions: () => null });
    await settle();
    store.renameBoard('Trip, renamed');
    sharing.flush();
    onSaveState.mockClear();
    sharing.stop();
    await settle();
    expect(onSaveState).not.toHaveBeenCalled();
  });
});

async function together() {
  const shared = await aliceShares();
  const bob = device('bob');
  await settle();
  const joined = bob.sharing.join(shared.shareId, server.shares.get(shared.shareId)!.links.edit!);
  await settle();
  await joined;
  return { ...shared, bob };
}

describe('editing together', () => {
  it('edits made at the same moment by two people are both kept, on both screens', async () => {
    const { alice, bob, trip } = await together();
    bob.store.openBoard(trip);
    const noteId = notes(alice.store, trip)[0].id;
    alice.store.openBoard(trip);
    alice.store.setNoteText(noteId, 'Pack the tent');
    bob.store.addCard('note');
    await settle();
    for (const s of [alice.store, bob.store]) {
      expect(notes(s, trip)).toHaveLength(2);
      expect(notes(s, trip).find((n) => n.id === noteId)?.text).toBe('Pack the tent');
    }
    expect(alice.store.workspace().boards[trip]).toEqual(bob.store.workspace().boards[trip]);
  });

  it('a sub-board added inside a shared board is shared too', async () => {
    const { alice, bob, trip } = await together();
    bob.store.openBoard(trip);
    const added = bob.store.addBoardCard();
    await settle();
    expect(alice.store.workspace().boards[added]).toBeDefined();
    expect(alice.sharing.isShared(added)).toBe(true);
  });

  it('the owner’s own boards are never sent to the people a board is shared with', async () => {
    const { alice, bob } = await together();
    const secret = alice.store.newBoard();
    alice.store.renameBoard('Diary');
    await settle();
    expect(bob.store.workspace().boards[secret]).toBeUndefined();
  });

  it('changes made without a connection are sent, and combined, once it is back', async () => {
    const { alice, bob, trip } = await together();
    alice.store.openBoard(trip);
    bob.store.openBoard(trip);
    server.control.offline = true;
    alice.store.renameBoard('Trip to Rome');
    await settle();
    server.control.offline = false;
    bob.store.addCard('note');
    alice.sharing.retry();
    await settle();
    for (const s of [alice.store, bob.store]) {
      expect(s.workspace().boards[trip].name).toBe('Trip to Rome');
      expect(notes(s, trip)).toHaveLength(2);
    }
  });

  it('after a reload, changes made here before it are combined with everyone else’s', async () => {
    const { alice, bob, trip, shareId } = await together();
    bob.store.openBoard(trip);
    // Bob edits offline, then closes the page.
    server.control.offline = true;
    bob.store.addCard('note');
    await settle();
    bob.sharing.stop();
    bob.store.flush();
    server.control.offline = false;
    alice.store.openBoard(trip);
    alice.store.renameBoard('Trip to Rome');
    await settle();
    // Bob opens the page again on the same device.
    const again = device('bob', bob.storage);
    await settle();
    expect(again.sharing.shareOf(trip)).toBe(shareId);
    for (const s of [alice.store, again.store]) {
      expect(s.workspace().boards[trip].name).toBe('Trip to Rome');
      expect(notes(s, trip)).toHaveLength(2);
    }
  });
});

describe('leaving and removing', () => {
  it('the owner can remove someone: the board goes from their screen', async () => {
    const { alice, bob, trip, sub, shareId } = await together();
    bob.store.openBoard(sub);
    await alice.sharing.removePerson(shareId, 'bob');
    await settle();
    expect(bob.store.workspace().boards[trip]).toBeUndefined();
    expect(bob.store.workspace().boards[sub]).toBeUndefined();
    expect(bob.store.getState().boards.open).toBe(bob.store.workspace().home);
    expect(shareInfo(bob.store)).toEqual([]);
    expect(bob.notices.join()).toContain('Trip');
    expect(shareInfo(alice.store)[0].people.map((p) => p.name)).toEqual(['Alice']);
  });

  it('someone can leave a board shared with them', async () => {
    const { alice, bob, trip, shareId } = await together();
    await bob.sharing.leave(shareId);
    await settle();
    expect(bob.store.workspace().boards[trip]).toBeUndefined();
    expect(shareInfo(alice.store)[0].people.map((p) => p.name)).toEqual(['Alice']);
    expect(alice.store.workspace().boards[trip]).toBeDefined();
  });

  it('the owner deleting a shared board deletes it for everyone', async () => {
    const { alice, bob, trip, shareId } = await together();
    await alice.sharing.deleteShare(shareId);
    await settle();
    expect(bob.store.workspace().boards[trip]).toBeUndefined();
    expect(alice.store.workspace().boards[trip]).toBeUndefined();
    expect(server.shares.has(shareId)).toBe(false);
  });

  it('only the owner can remove people, turn the link off or delete', async () => {
    const { bob, shareId } = await together();
    await expect(bob.sharing.removePerson(shareId, 'alice')).rejects.toThrow();
    await expect(bob.sharing.linksOff(shareId)).rejects.toThrow();
    await expect(bob.sharing.deleteShare(shareId)).rejects.toThrow();
  });
});

describe('a busy board', () => {
  it('two people adding and typing in quick turns end up with the same board, nothing lost', async () => {
    const { alice, bob, trip } = await together();
    alice.store.openBoard(trip);
    bob.store.openBoard(trip);
    for (let i = 0; i < 10; i++) {
      alice.store.addCard('note');
      await vi.advanceTimersByTimeAsync(300 + ((i * 137) % 700));
      bob.store.addCard('note');
      const last = notes(bob.store, trip).at(-1)!;
      bob.store.setNoteText(last.id, `bob ${i}`);
      await vi.advanceTimersByTimeAsync((i * 251) % 900);
    }
    await settle();
    await settle();
    expect(notes(alice.store, trip)).toHaveLength(21);
    expect(alice.store.workspace().boards[trip]).toEqual(bob.store.workspace().boards[trip]);
    expect(notes(alice.store, trip).filter((n) => n.text.startsWith('bob'))).toHaveLength(10);
  });
});

describe('review fixes (2026-10-05)', () => {
  it('removing someone changes the link, so the copy they have stops working', async () => {
    const { alice, bob, shareId } = await together();
    const oldKey = server.shares.get(shareId)!.links.edit!;
    await alice.sharing.removePerson(shareId, 'bob');
    await settle();
    expect(server.shares.get(shareId)!.links.edit).not.toBe(oldKey);
    await expect(bob.sharing.join(shareId, oldKey)).rejects.toThrow();
  });

  it('a refused save isn’t tried again and again: it waits for the next change', async () => {
    const { alice, trip } = await together();
    alice.store.openBoard(trip);
    server.control.refuse = true;
    const before = server.control.writes;
    alice.store.renameBoard('Too big');
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.control.writes - before).toBe(1);
    server.control.refuse = false;
    alice.store.renameBoard('Fine now');
    await settle();
    expect(server.shares.get([...server.shares.keys()][0])!.data).toContain('Fine now');
  });

  it('the screen’s list of a shared board’s boards drops a board deleted from it', async () => {
    const { alice, trip, sub } = await together();
    alice.store.openBoard(trip);
    alice.store.deleteBoard(sub);
    await settle();
    expect(shareInfo(alice.store)[0].boards).toEqual([trip]);
  });
});

describe('security review fixes: a share never takes this person’s own boards (2026-10-05)', () => {
  const mallory = person('mallory');
  const opening = (b: Board, to: string) => B.addCard(b, createBoardCard(to, `card-${to}`), { type: 'loose', x: 0, y: 0 });
  const named = (name: string) => ({ ...B.createBoard(), name });

  /** Bob, with a private board "Diary" (one note in it). */
  async function bobWithDiary() {
    const bob = device('bob');
    await settle();
    const diary = bob.store.newBoard();
    bob.store.renameBoard('Diary');
    bob.store.addCard('note');
    bob.store.openBoard(bob.store.workspace().home);
    const before = bob.store.workspace().boards[diary];
    return { bob, diary, before };
  }

  /** Mallory puts a share online as she likes (any root, any boards) and Bob opens its link. */
  async function malloryShares(root: string, boards: Record<string, Board>) {
    await server.server.createShare(mallory, 'sbad', root, 'badkey', serializeShare(Object.keys(boards)[0], boards), 'mallory-page');
  }

  it('a share whose starting board isn’t one of its boards can’t be opened, and takes nothing', async () => {
    const { bob, diary, before } = await bobWithDiary();
    await malloryShares(diary, { m1: named('Bait') });
    const joined = bob.sharing.join('sbad', 'badkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(bob.sharing.isShared(diary)).toBe(false);
    expect(bob.store.workspace().boards[diary]).toEqual(before);
    expect(bob.store.workspace().boards.m1).toBeUndefined();
  });

  it('a board card in the share pointing at one of their boards doesn’t take that board in', async () => {
    const { bob, diary, before } = await bobWithDiary();
    await malloryShares('m1', { m1: opening(named('Bait'), diary) });
    const joined = bob.sharing.join('sbad', 'badkey');
    await settle();
    expect(await joined).toBe('m1');
    expect(bob.sharing.isShared(diary)).toBe(false);
    expect(shareInfo(bob.store)[0].boards).toEqual(['m1']);
    // Bob edits the shared board: his diary is still not sent.
    bob.store.openBoard('m1');
    bob.store.addCard('note');
    await settle();
    expect(server.shares.get('sbad')!.data).not.toContain('Diary');
    // Mallory deletes it: Bob’s diary stays.
    await server.server.deleteShare(mallory, 'sbad');
    await settle();
    expect(bob.store.workspace().boards[diary]).toEqual(before);
  });

  it('a board in the share with the id of one of their boards doesn’t replace it', async () => {
    const { bob, diary, before } = await bobWithDiary();
    await malloryShares('m1', { m1: opening(named('Bait'), diary), [diary]: named('Overwritten') });
    const joined = bob.sharing.join('sbad', 'badkey');
    await settle();
    await joined;
    expect(bob.store.workspace().boards[diary]).toEqual(before);
    expect(bob.sharing.isShared(diary)).toBe(false);
  });

  it('a card pointing at one of their boards, added online later, doesn’t take it in either', async () => {
    const { bob, diary, before } = await bobWithDiary();
    await malloryShares('m1', { m1: named('Bait') });
    const joined = bob.sharing.join('sbad', 'badkey');
    await settle();
    await joined;
    const s = server.shares.get('sbad')!;
    await server.server.write(mallory, 'sbad', serializeShare('m1', { m1: opening(named('Bait'), diary), [diary]: named('Overwritten') }), 'mallory-page', s.rev);
    await settle();
    expect(bob.sharing.isShared(diary)).toBe(false);
    expect(bob.store.workspace().boards[diary]).toEqual(before);
    expect(bob.store.workspace().boards.m1.cards[`card-${diary}`]).toBeDefined();
  });
});

describe('security review fixes: removing someone and opening a page again (2026-10-05)', () => {
  it('removing someone and changing the link happen in one go: the old link never lets them back in', async () => {
    const { alice, shareId } = await together();
    const oldKey = server.shares.get(shareId)!.links.edit!;
    // Bob tries the old link at every step of Alice’s change.
    const bobBackend = server.backendFor(person('bob'));
    const original = { ...server.server };
    for (const step of ['removePerson', 'makeLink'] as const) {
      (server.server as unknown as Record<string, unknown>)[step] = async (...args: unknown[]) => {
        await (original[step] as (...a: unknown[]) => Promise<void>)(...args);
        await bobBackend.join(shareId, oldKey).catch(() => {});
      };
    }
    await alice.sharing.removePerson(shareId, 'bob');
    await settle();
    expect(server.shares.get(shareId)!.people.map((p) => p.uid)).toEqual(['alice']);
    expect(server.shares.get(shareId)!.links.edit).not.toBe(oldKey);
  });

  it('if removing someone fails, nothing changes', async () => {
    const { alice, shareId } = await together();
    const oldKey = server.shares.get(shareId)!.links.edit!;
    server.control.offline = true;
    await expect(alice.sharing.removePerson(shareId, 'bob')).rejects.toThrow();
    server.control.offline = false;
    expect(server.shares.get(shareId)!.people.map((p) => p.uid)).toEqual(['alice', 'bob']);
    expect(server.shares.get(shareId)!.links.edit).toBe(oldKey);
  });

  it('on a page opened again, the shared boards are known as shared straight away, even when the list can’t be read', async () => {
    const { bob, trip, sub } = await together();
    bob.sharing.stop();
    bob.store.flush();
    server.control.offline = true;
    const again = device('bob', bob.storage);
    // Before anything arrives: the person’s own boards must not take these as theirs.
    expect(again.sharing.isShared(trip)).toBe(true);
    expect(again.sharing.isShared(sub)).toBe(true);
    await settle();
    expect(again.sharing.isShared(trip)).toBe(true);
  });

  it('shared boards missing on a page opened again are never deleted for everyone: they come back', async () => {
    const { alice, bob, trip, sub, shareId } = await together();
    bob.sharing.stop();
    // The boards went from Bob’s device while the page was closed.
    bob.store.replaceBoards({ [trip]: null, [sub]: null });
    bob.store.flush();
    const again = device('bob', bob.storage);
    await settle();
    await settle();
    expect(server.shares.get(shareId)!.data).toContain('Trip');
    expect(alice.store.workspace().boards[sub]).toBeDefined();
    expect(again.store.workspace().boards[trip]?.name).toBe('Trip');
  });
});

describe('code review fixes (2026-10-06)', () => {
  const named = (name: string) => ({ ...B.createBoard(), name });

  it('someone a board is shared with can’t overwrite one of the owner’s own boards through it', async () => {
    const { alice, trip, shareId } = await together();
    const diary = alice.store.newBoard();
    alice.store.renameBoard('Diary');
    alice.store.addCard('note');
    const before = alice.store.workspace().boards[diary];
    await settle();
    const s = server.shares.get(shareId)!;
    const boards = JSON.parse(s.data).boards as Record<string, Board>;
    await server.server.write(person('bob'), shareId, serializeShare(trip, { ...boards, [diary]: named('Overwritten') }), 'bob-page', s.rev);
    await settle();
    expect(alice.store.workspace().boards[diary]).toEqual(before);
    expect(alice.sharing.isShared(diary)).toBe(false);
  });

  it('the owner’s other device, with an old copy of the board from before it was shared, takes the share', async () => {
    const alice = device('alice');
    await settle();
    const trip = alice.store.newBoard();
    alice.store.renameBoard('Trip');
    const sub = alice.store.addBoardCard();
    alice.store.flush();
    const laptop = memoryStorage();
    alice.storage.data.forEach((v, k) => laptop.setItem(k, v));
    const shareId = await alice.sharing.share(trip);
    // The laptop doesn't know about the share yet; it is on Alice's list online.
    await settle();
    const other = device('alice', laptop);
    await settle();
    expect(other.sharing.shareOf(trip)).toBe(shareId);
    expect(other.sharing.isShared(sub)).toBe(true);
  });

  it('a later version without its starting board isn’t taken: the shared boards stay as they were', async () => {
    const { alice, trip, sub, shareId } = await together();
    const s = server.shares.get(shareId)!;
    await server.server.write(person('bob'), shareId, serializeShare('x', { x: named('Other') }), 'bob-page', s.rev);
    await settle();
    expect(alice.sharing.isShared(trip)).toBe(true);
    expect(alice.sharing.isShared(sub)).toBe(true);
    expect(alice.store.workspace().boards[trip].name).toBe('Trip');
  });

  it('the starting board gone from this device comes straight back, and the boards inside it stay shared', async () => {
    const { bob, trip, sub, shareId } = await together();
    bob.store.replaceBoards({ [trip]: null });
    expect(bob.sharing.isShared(sub)).toBe(true);
    await settle();
    expect(bob.store.workspace().boards[trip]?.name).toBe('Trip');
    expect(server.shares.get(shareId)!.data).toContain('Trip');
  });

  it('a change made while a refused save was still on its way is tried once more', async () => {
    const { alice, trip, shareId } = await together();
    alice.store.openBoard(trip);
    // Saves take a while to be answered, and are refused.
    const write = server.server.write;
    let release: () => void = () => {};
    server.server.write = async (...args) => {
      await new Promise<void>((done) => (release = done));
      return write(...args);
    };
    server.control.refuse = true;
    alice.store.renameBoard('Too big');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    alice.store.renameBoard('Smaller');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    // The first save is answered (refused); the change made meanwhile goes once the cap allows it.
    release();
    await vi.advanceTimersByTimeAsync(10);
    server.control.refuse = false;
    release();
    await settle();
    release();
    await settle();
    expect(server.shares.get(shareId)!.data).toContain('Smaller');
  });

  it('removing someone keeps the link turned off if it was turned off meanwhile (on another device)', async () => {
    const { alice, shareId } = await together();
    await server.server.linksOff(person('alice'), shareId);
    // Alice's page hasn't heard yet.
    await alice.sharing.removePerson(shareId, 'bob');
    expect(server.shares.get(shareId)!.links.edit).toBeNull();
  });
});

describe('security review fix: a deleted share’s id used again (2026-10-06)', () => {
  it('a device closed when the share was deleted doesn’t carry on with someone else’s share of the same id', async () => {
    const { alice, bob, trip, shareId } = await together();
    // Bob's page is closed.
    bob.sharing.stop();
    bob.store.flush();
    await alice.sharing.deleteShare(shareId);
    await settle();
    // Someone who had it makes a new share with the same id; Bob's old member record still lets him in.
    const mallory = person('mallory');
    await server.server.createShare(mallory, shareId, trip, 'k', serializeShare(trip, { [trip]: { ...B.createBoard(), name: 'Trip' } }), 'm');
    server.shares.get(shareId)!.people.push({ ...person('bob'), role: 'edit' });
    const again = device('bob', bob.storage);
    await settle();
    expect(again.sharing.shareOf(trip)).toBeNull();
    expect(shareInfo(again.store)).toEqual([]);
    expect(server.shares.get(shareId)!.rev).toBe(1);
  });
});

describe('main session check fixes (2026-10-06)', () => {
  /** Bob makes a sub-board "Diary" on his home board, with a note "secret" in it. */
  function bobDiary(bob: ReturnType<typeof device>) {
    const home = bob.store.workspace().home;
    bob.store.openBoard(home);
    const diary = bob.store.addBoardCard();
    bob.store.openBoard(diary);
    bob.store.renameBoard('Diary');
    bob.store.addCard('note');
    bob.store.setNoteText(notes(bob.store, diary)[0].id, 'secret');
    bob.store.openBoard(home);
    const cardId = Object.values(bob.store.workspace().boards[home].cards).find((c) => c.kind === 'board' && c.boardId === diary)!.id;
    return { diary, cardId, before: bob.store.workspace().boards[diary] };
  }

  it('a card to one of your own boards, pasted into a shared board, keeps that board yours: it isn’t sent, nor deleted on removal', async () => {
    const { alice, bob, trip, shareId } = await together();
    const { diary, cardId, before } = bobDiary(bob);
    await settle();
    bob.store.select(cardId);
    expect(bob.store.copySelection()).toBe(true);
    bob.store.openBoard(trip);
    expect(bob.store.paste()).toBe(true);
    await settle();
    expect(bob.sharing.isShared(diary)).toBe(false);
    expect(server.shares.get(shareId)!.data).not.toContain('secret');
    expect(alice.store.workspace().boards[diary]).toBeUndefined();
    // The card itself is on the shared board (it only opens the board for Bob).
    expect(Object.values(alice.store.workspace().boards[trip].cards).some((c) => c.kind === 'board' && c.boardId === diary)).toBe(true);
    await alice.sharing.removePerson(shareId, 'bob');
    await settle();
    expect(bob.store.workspace().boards[diary]).toEqual(before);
  });

  it('a sub-board made inside a shared board, before a reload, is still shared after it', async () => {
    const { bob, trip, shareId } = await together();
    bob.store.openBoard(trip);
    server.control.offline = true;
    const added = bob.store.addBoardCard();
    await settle();
    bob.sharing.stop();
    bob.store.flush();
    const again = device('bob', bob.storage);
    expect(again.sharing.isShared(added)).toBe(true);
    server.control.offline = false;
    await settle();
    expect(again.sharing.shareOf(added)).toBe(shareId);
    expect(server.shares.get(shareId)!.data).toContain(added);
  });

  /** Alice shares Trip; Bob (keeping versions) joins it. */
  async function togetherWithVersions(versions: VersionStore) {
    const shared = await aliceShares();
    const bob = device('bob', memoryStorage(), versions);
    await settle();
    const joined = bob.sharing.join(shared.shareId, server.shares.get(shared.shareId)!.links.edit!);
    await settle();
    await joined;
    return { ...shared, bob };
  }

  const newestHasTrip = async (versions: VersionStore) => {
    const [newest] = await versions.list();
    return Boolean(newest && (await versions.get(newest.id))?.includes('"Trip"'));
  };

  for (const why of ['removed', 'left', 'deleted'] as const) {
    it(`a shared board that goes from this device (${why}) is saved as a version first`, async () => {
      const versions = localVersionStore(memoryStorage());
      const { alice, bob, trip, shareId } = await togetherWithVersions(versions);
      if (why === 'removed') await alice.sharing.removePerson(shareId, 'bob');
      if (why === 'left') await bob.sharing.leave(shareId);
      if (why === 'deleted') await alice.sharing.deleteShare(shareId);
      await settle();
      expect(bob.store.workspace().boards[trip]).toBeUndefined();
      expect(await newestHasTrip(versions)).toBe(true);
    });
  }

  it('the owner’s other device, where the share is deleted, saves a version first too', async () => {
    const versions = localVersionStore(memoryStorage());
    const { alice, trip, shareId } = await aliceShares();
    alice.store.flush();
    const laptop = memoryStorage();
    alice.storage.data.forEach((v, k) => laptop.setItem(k, v));
    const other = device('alice', laptop, versions);
    await settle();
    expect(other.sharing.shareOf(trip)).toBe(shareId);
    await alice.sharing.deleteShare(shareId);
    await settle();
    expect(other.store.workspace().boards[trip]).toBeUndefined();
    expect(await newestHasTrip(versions)).toBe(true);
  });

  it('the owner’s other device takes the deleted share away (into its Trash) even while another share is still loading (job 376)', async () => {
    const { alice, trip, shareId } = await aliceShares();
    alice.store.flush();
    const laptop = memoryStorage();
    alice.storage.data.forEach((v, k) => laptop.setItem(k, v));
    const other = device('alice', laptop);
    await settle();
    expect(other.sharing.shareOf(trip)).toBe(shareId);
    other.store.setShares(other.store.getState().ui.shares, false); // as while another share loads
    await alice.sharing.deleteShare(shareId);
    await settle();
    expect(other.store.workspace().boards[trip]).toBeUndefined();
    expect(other.store.workspace().trash?.[trip]).toBeDefined();
  });

  it('deleting a board picks the way: the owner’s shared board goes for everyone, with one version saved first', async () => {
    const versions = localVersionStore(memoryStorage());
    const alice = device('alice', memoryStorage(), versions);
    await settle();
    const trip = alice.store.newBoard();
    alice.store.renameBoard('Trip');
    const shareId = await alice.sharing.share(trip);
    await settle();
    await deleteBoardSafely(alice.store, versions, trip, alice.sharing);
    await settle();
    expect(alice.store.workspace().boards[trip]).toBeUndefined();
    expect(server.shares.has(shareId)).toBe(false);
    expect(await newestHasTrip(versions)).toBe(true);
    expect(await versions.list()).toHaveLength(1);
  });

  it('the owner’s delete for everyone saves its version before the shared board is deleted online', async () => {
    const versions = localVersionStore(memoryStorage());
    const alice = device('alice', memoryStorage(), versions);
    await settle();
    const trip = alice.store.newBoard();
    alice.store.renameBoard('Trip');
    const shareId = await alice.sharing.share(trip);
    await settle();
    let savedFirst = false;
    const deleteShare = alice.sharing.deleteShare;
    alice.sharing.deleteShare = async (id) => {
      savedFirst = await newestHasTrip(versions);
      return deleteShare(id);
    };
    await deleteBoardSafely(alice.store, versions, trip, alice.sharing);
    expect(savedFirst).toBe(true);
    expect(server.shares.has(shareId)).toBe(false);
  });

  it('deleting a board someone shared with this person does nothing (only they can delete it)', async () => {
    const { bob, trip, shareId } = await together();
    await deleteBoardSafely(bob.store, null, trip, bob.sharing);
    await settle();
    expect(bob.store.workspace().boards[trip]).toBeDefined();
    expect(server.shares.has(shareId)).toBe(true);
  });

  it('a version that can’t be saved doesn’t hold the boards’ going', async () => {
    const hanging: VersionStore = { list: () => new Promise(() => {}), get: async () => null, save: () => new Promise(() => {}), remove: async () => {} };
    const { alice, bob, trip, shareId } = await togetherWithVersions(hanging);
    await alice.sharing.removePerson(shareId, 'bob');
    await settle();
    expect(bob.store.workspace().boards[trip]).toBeUndefined();
  });
});

describe('code review of the main session check fixes (2026-10-06)', () => {
  /** Bob makes a sub-board "Diary" on his home board, with a note "secret" in it; returns its card. */
  function diaryOn(bob: ReturnType<typeof device>) {
    const home = bob.store.workspace().home;
    bob.store.openBoard(home);
    const diary = bob.store.addBoardCard();
    bob.store.openBoard(diary);
    bob.store.renameBoard('Diary');
    bob.store.addCard('note');
    bob.store.setNoteText(notes(bob.store, diary)[0].id, 'secret');
    bob.store.openBoard(home);
    const cardId = Object.values(bob.store.workspace().boards[home].cards).find((c) => c.kind === 'board' && c.boardId === diary)!.id;
    return { diary, cardId };
  }

  it('a card to your own board pasted onto a shared board offline stays yours after a reload', async () => {
    const { bob, trip, shareId } = await together();
    const { diary, cardId } = diaryOn(bob);
    await settle();
    server.control.offline = true;
    bob.store.select(cardId);
    bob.store.copySelection();
    bob.store.openBoard(trip);
    bob.store.paste();
    await settle();
    bob.sharing.stop();
    bob.store.flush();
    const again = device('bob', bob.storage);
    expect(again.sharing.isShared(diary)).toBe(false);
    server.control.offline = false;
    await settle();
    expect(again.sharing.isShared(diary)).toBe(false);
    expect(server.shares.get(shareId)!.data).not.toContain('secret');
  });

  it('a sub-board made on a shared board and moved to another of its boards stays shared', async () => {
    const { bob, trip, sub, shareId } = await together();
    bob.store.openBoard(trip);
    server.control.offline = true;
    const made = bob.store.addBoardCard();
    bob.store.openBoard(made);
    bob.store.renameBoard('Packing');
    bob.store.openBoard(trip);
    const cardId = Object.values(bob.store.workspace().boards[trip].cards).find((c) => c.kind === 'board' && c.boardId === made)!.id;
    // Cut (copy, then delete) and paste onto the sub-board.
    bob.store.select(cardId);
    bob.store.copySelection();
    bob.store.deleteSelection();
    bob.store.openBoard(sub);
    bob.store.paste();
    server.control.offline = false;
    bob.sharing.retry();
    await settle();
    expect(bob.sharing.isShared(made)).toBe(true);
    expect(server.shares.get(shareId)!.data).toContain('Packing');
  });

  it('the boards in shares kept on this device can be listed before anything is open', async () => {
    const { bob, trip, sub } = await together();
    bob.sharing.stop();
    expect([...boardsInKeptShares(bob.storage, 'bob')].sort()).toEqual([sub, trip].sort());
    // Another person on this device, with a list of their own: not theirs.
    bob.storage.setItem('note-board:shares:carol', '[]');
    expect(boardsInKeptShares(bob.storage, 'carol').size).toBe(0);
    // No list kept yet: a share on another account's list here is that account's (job #145), so it doesn't count.
    expect(boardsInKeptShares(bob.storage, 'dave').size).toBe(0);
    // One on no account's list (kept by an older version of the app) still counts.
    bob.storage.data.delete(sharesKey('bob'));
    expect(boardsInKeptShares(bob.storage, 'dave').size).toBe(2);
  });

  it('another account’s shared board left on the device isn’t shown to, or uploaded into, the next account (job #145)', async () => {
    const carol = person('carol');
    await server.server.createShare(carol, 'sc', 'cr', 'k', serializeShare('cr', { cr: { ...B.createBoard(), name: 'Carol’s plans' } }), 'c');
    await server.server.join(person('alice'), 'sc', 'k');
    // Alice used this browser: she has Carol's shared board here. Then she signed out.
    const alice = device('alice');
    await settle();
    alice.store.flush();
    alice.sharing.stop();
    const storage = alice.storage;
    expect(Object.values(readWorkspace(storage.getItem('note-board:v1'))!.ws.boards).map((b) => b.name)).toContain('Carol’s plans');
    // Bob signs in on the same browser (he has his own boards online), wired as src/sync/session.ts
    // does. His shares list is slow, so his own boards start syncing first (after SHARED_WAIT_MS).
    const store = createStore(storage, (fn) => fn());
    let send: ((doc: RemoteDoc | null) => void) | null = null;
    const writes: RemoteDoc[] = [];
    const online: Remote = { watch: (onChange) => ((send = onChange), () => {}), write: (doc) => (writes.push(doc), Promise.resolve()) };
    const real = server.backendFor(person('bob'));
    const slow = {
      ...real,
      watchMyShares: (...args: Parameters<typeof real.watchMyShares>) => {
        let stop = () => {};
        const t = setTimeout(() => (stop = real.watchMyShares(...args)), 8000);
        return () => (clearTimeout(t), stop());
      },
    };
    let sharing: ReturnType<typeof startSharing> | null = null;
    const guard = ownBoardsGuard(store, online, (id) => sharing!.isShared(id), boardsInKeptShares(storage, 'bob'));
    let sync: ReturnType<typeof startSync> | null = null;
    const startOwn = () => {
      sync ??= startSync(store, guard.remote, { client: 'bob-page', onReady: () => {}, onError: () => {}, isShared: guard.isShared });
    };
    sharing = startSharing(store, slow, { client: 'bob-page', storage, onReady: () => (guard.known(), sync ? sync.sharedChanged() : startOwn()) });
    setTimeout(startOwn, 5000);
    await vi.advanceTimersByTimeAsync(5001);
    send!({ data: serializeWorkspace({ home: 'home', boards: { home: { ...B.createBoard(), name: 'Bob home' } } }), client: 'bob-laptop' });
    await settle();
    await settle();
    const uploaded = writes.flatMap((w) => Object.values(readWorkspace(w.data)!.ws.boards).map((b) => b.name));
    expect({ here: Object.values(store.workspace().boards).map((b) => b.name), uploaded }).toEqual({ here: ['Bob home'], uploaded: [] });
    sharing.stop();
    sync!.stop();
  });
});

describe('restoring before the shared boards are known (job #33)', () => {
  /** An old backup of every board on `s`, with board `id` and the home board named differently. */
  function oldBackup(s: Store, id: string) {
    const ws = s.workspace();
    const boards = { ...ws.boards, [id]: { ...ws.boards[id], name: 'Old trip' }, [ws.home]: { ...ws.boards[ws.home], name: 'Old home' } };
    return serializeWorkspace({ home: ws.home, boards });
  }
  /** The page is opened again on the same device; nothing from the server has arrived yet. */
  function reload(d: ReturnType<typeof device>, uid: string) {
    d.sharing.stop();
    d.store.flush();
    return device(uid, d.storage);
  }
  const homeNamed = (s: Store, name: string) => {
    const ws = s.workspace();
    return serializeWorkspace({ home: ws.home, boards: { [ws.home]: { ...ws.boards[ws.home], name } } });
  };

  it('on a device that has never heard from the server, a restore waits and changes nothing', async () => {
    const carol = device('carol');
    carol.store.renameBoard('Now');
    const backup = homeNamed(carol.store, 'Then');
    expect(carol.store.restoreBackup(backup)).toBe('loading');
    expect(carol.store.restoreVersion(readWorkspace(backup)!.ws)).toBe('loading');
    expect(carol.store.boardName(carol.store.workspace().home)).toBe('Now');
    await settle();
    expect(carol.store.restoreBackup(backup)).toEqual([]);
    expect(carol.store.boardName(carol.store.workspace().home)).toBe('Then');
  });

  it('shares kept on this device guard a restore from the first moment', async () => {
    const { bob, trip } = await together();
    const backup = oldBackup(bob.store, trip);
    const again = reload(bob, 'bob');
    expect(again.store.restoreBackup(backup)).toEqual([trip]);
    expect(again.store.boardName(trip)).toBe('Trip');
    expect(again.store.boardName(again.store.workspace().home)).toBe('Old home');
    again.store.openBoard(trip);
    expect(again.store.restoreVersion(readWorkspace(backup)!.ws)).toEqual([trip]);
    expect(again.store.boardName(trip)).toBe('Trip');
  });

  it('a share on this device’s list whose boards aren’t kept here: the restore waits until it arrives', async () => {
    const { bob, trip, shareId } = await together();
    const backup = oldBackup(bob.store, trip);
    // Another device of Bob's that listed the share but couldn't keep its boards (storage full).
    const storage = memoryStorage();
    storage.setItem(sharesKey('bob'), JSON.stringify([{ id: shareId, owner: false, ownerUid: 'alice' }]));
    const again = device('bob', storage);
    expect(again.store.restoreBackup(backup)).toBe('loading');
    expect(again.store.workspace().boards[trip]).toBeUndefined();
    await settle();
    expect(again.store.restoreBackup(backup)).toEqual([trip]);
    expect(again.store.boardName(trip)).toBe('Trip');
  });

  it('a share joined since on another device: once the server lists it, the restore waits until it arrives', async () => {
    const { bob, trip } = await together();
    // Another device of Bob's, which kept his list from before he joined.
    const storage = memoryStorage();
    storage.setItem(sharesKey('bob'), '[]');
    const real = server.backendFor(person('bob'));
    let release = () => {};
    const backend = {
      ...real,
      watchShare: (id: string, onChange: (doc: ShareDoc | null) => void, onError: (e: unknown) => void) => {
        let stop = () => {};
        release = () => void (stop = real.watchShare(id, onChange, onError));
        return () => stop();
      },
    };
    const store = createStore(storage, (fn) => fn());
    startSharing(store, backend, { client: 'bob-other', storage });
    const ws = store.workspace();
    const version = { home: ws.home, boards: { ...ws.boards, [trip]: { ...bob.store.workspace().boards[trip], name: 'Old trip' } } };
    await settle();
    expect(store.restoreVersion(version)).toBe('loading');
    expect(store.workspace().boards[trip]).toBeUndefined();
    release();
    await settle();
    store.openBoard(trip);
    expect(store.restoreVersion(version)).toEqual([trip]);
    expect(store.boardName(trip)).toBe('Trip');
  });

  it('someone with no shares: once the server has said so, the next page restores at once', async () => {
    const carol = device('carol');
    await settle();
    const again = reload(carol, 'carol');
    expect(again.store.restoreBackup(homeNamed(again.store, 'Then'))).toEqual([]);
    expect(again.store.boardName(again.store.workspace().home)).toBe('Then');
  });

  it('a share list the server won’t give doesn’t stop restoring for good', async () => {
    const backend = { ...server.backendFor(person('erin')), watchMyShares: (_: unknown, onError: (e: unknown) => void) => (setTimeout(() => onError(new Error('refused'))), () => {}) };
    const store = createStore(memoryStorage(), (fn) => fn());
    startSharing(store, backend, { client: 'erin-page', storage: memoryStorage() });
    const backup = homeNamed(store, 'Then');
    expect(store.restoreBackup(backup)).toBe('loading');
    await settle();
    expect(store.restoreBackup(backup)).toEqual([]);
  });
});

describe('a shared board this app can’t read, never opened on this device (whole-app review H2)', () => {
  // Saved by a newer version of the app: this one can't read it.
  const newer = JSON.stringify({ version: 99, home: 'n1', boards: { n1: { name: 'New' } } });
  const dan = person('dan');

  it('the rest of the boards still start syncing, and the device’s own boards are uploaded', async () => {
    await server.server.createShare(dan, 'snew', 'n1', 'newkey', newer, 'dan-page');
    await server.server.join(person('bob'), 'snew', 'newkey');
    const storage = memoryStorage();
    const store = createStore(storage, (fn) => fn());
    const home = store.workspace().home;
    // Bob's own boards online, wired as src/sync/session.ts does.
    let send: ((doc: RemoteDoc | null) => void) | null = null;
    const writes: RemoteDoc[] = [];
    const online: Remote = {
      watch: (onChange) => ((send = onChange), () => {}),
      write: (doc) => (writes.push(doc), Promise.resolve()),
    };
    let sharing: ReturnType<typeof startSharing> | null = null;
    const guard = ownBoardsGuard(store, online, (id) => sharing!.isShared(id), boardsInKeptShares(storage, 'bob'));
    const sync = startSync(store, guard.remote, { client: 'bob-page', onReady: () => {}, onError: () => {}, isShared: guard.isShared });
    const onReady = vi.fn(() => {
      guard.known();
      sync.sharedChanged();
    });
    sharing = startSharing(store, server.backendFor(person('bob')), { client: 'bob-page', storage, onReady });
    send!({ data: serializeWorkspace({ home, boards: { [home]: store.workspace().boards[home] } }), client: 'phone' });
    // A board made on this device once its online copy is in: held back while the shares aren't known.
    const diary = store.newBoard();
    store.renameBoard('Diary');
    store.openBoard(home);
    await settle();
    expect(onReady).toHaveBeenCalled();
    expect(store.getState().ui.sharesKnown).toBe(true);
    expect(store.boardName(diary)).toBe('Diary');
    expect(Object.keys(readWorkspace(writes.at(-1)?.data ?? null)?.ws.boards ?? {})).toContain(diary);
    // Nothing of the unreadable share is taken, and it is left as it is online.
    expect(sharing.isShared(diary)).toBe(false);
    expect(store.workspace().boards.n1).toBeUndefined();
    expect(server.shares.get('snew')!.data).toBe(newer);
  });

  it('opening its link fails rather than waiting for ever', async () => {
    await server.server.createShare(dan, 'snew', 'n1', 'newkey', newer, 'dan-page');
    const bob = device('bob');
    await settle();
    const joined = bob.sharing.join('snew', 'newkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(bob.store.workspace().boards.n1).toBeUndefined();
    expect(server.shares.get('snew')!.data).toBe(newer);
  });

  /** `who`'s page whose leaving is watched; `fresh`: a new device whose shared-boards list never loads. */
  function watchedDevice(who: Person, fresh = false) {
    const storage = memoryStorage();
    const store = createStore(storage, (fn) => fn());
    const real = server.backendFor(who);
    const leave = vi.fn((id: string) => real.leave(id));
    const watchMyShares = fresh ? () => () => {} : real.watchMyShares;
    const sharing = startSharing(store, { ...real, leave, watchMyShares }, { client: `${who.uid}-page`, storage });
    return { store, sharing, leave };
  }

  it('opening its link fails without taking anyone off it: its owner, a member, or someone new', async () => {
    await server.server.createShare(dan, 'snew', 'n1', 'newkey', newer, 'dan-page');
    await server.server.join(person('bob'), 'snew', 'newkey');
    for (const who of [dan, person('bob'), person('carol')]) {
      // A new device (or storage cleared): the link is opened before the list of shared boards has
      // loaded, so this page doesn't yet know the share is theirs.
      const page = watchedDevice(who);
      const joined = page.sharing.join('snew', 'newkey');
      joined.catch(() => {});
      await settle();
      await expect(joined).rejects.toThrow();
      expect(page.leave).not.toHaveBeenCalled();
    }
    // Still on everyone's list, so a version of the app that can read it opens it.
    expect(server.shares.get('snew')!.people.map((p) => p.uid)).toEqual(['dan', 'bob', 'carol']);
    expect(server.shares.get('snew')!.data).toBe(newer);
  });

  it('its owner opening the link of their share whose starting board is missing isn’t taken off it either', async () => {
    // Saved by someone it is shared with, without its starting board (the rules allow that).
    await server.server.createShare(dan, 'sroot', 'n1', 'rootkey', serializeShare('x1', { x1: { ...B.createBoard(), name: 'Other' } }), 'dan-page');
    const page = watchedDevice(dan);
    const joined = page.sharing.join('sroot', 'rootkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(page.leave).not.toHaveBeenCalled();
    expect(server.shares.get('sroot')!.people.map((p) => p.uid)).toEqual(['dan']);
  });

  it('a later version this app can read is taken', async () => {
    await server.server.createShare(dan, 'snew', 'n1', 'newkey', newer, 'dan-page');
    await server.server.join(person('bob'), 'snew', 'newkey');
    const bob = device('bob');
    await settle();
    expect(bob.store.workspace().boards.n1).toBeUndefined();
    await server.server.write(dan, 'snew', serializeShare('n1', { n1: { ...B.createBoard(), name: 'Readable' } }), 'dan-page', 1);
    await settle();
    expect(bob.store.boardName('n1')).toBe('Readable');
    expect(bob.sharing.isShared('n1')).toBe(true);
  });

  it('one already opened here keeps its boards as they were, and isn’t overwritten online', async () => {
    const { bob, trip, shareId } = await together();
    const before = bob.store.workspace().boards[trip];
    const later = JSON.stringify({ version: 99, home: trip, boards: { [trip]: { name: 'Newer' } } });
    await server.server.write(person('alice'), shareId, later, 'alice-newer-page', server.shares.get(shareId)!.rev);
    await settle();
    expect(bob.store.workspace().boards[trip]).toEqual(before);
    expect(bob.sharing.isShared(trip)).toBe(true);
    bob.store.openBoard(trip);
    bob.store.addCard('note');
    await settle();
    expect(server.shares.get(shareId)!.data).toBe(later);
  });
});

describe('a shared board this app can’t read for another reason: damaged, old format, older version (job 98)', () => {
  const dan = person('dan');
  const kinds: [string, string][] = [
    ['damaged', 'not json {'],
    ['the old single-board format', serializeBoard({ ...B.createBoard(), name: 'Old' })],
    ['an older version', JSON.stringify({ version: 2, home: 'n1', boards: { n1: { ...B.createBoard(), name: 'Older' } } })],
  ];

  /** `who`'s page whose leaving is watched; `fresh`: a new device whose shared-boards list never loads. */
  function watchedDevice(who: Person, fresh = false) {
    const storage = memoryStorage();
    const store = createStore(storage, (fn) => fn());
    const real = server.backendFor(who);
    const leave = vi.fn((id: string) => real.leave(id));
    const watchMyShares = fresh ? () => () => {} : real.watchMyShares;
    const sharing = startSharing(store, { ...real, leave, watchMyShares }, { client: `${who.uid}-page`, storage });
    return { store, sharing, leave };
  }

  for (const [kind, data] of kinds) {
    it(`${kind}: the shares still count as known, and nothing of it is taken`, async () => {
      await server.server.createShare(dan, 'sbad', 'n1', 'badkey', data, 'dan-page');
      await server.server.join(person('bob'), 'sbad', 'badkey');
      const bob = device('bob');
      await settle();
      expect(bob.store.getState().ui.sharesKnown).toBe(true);
      expect(bob.store.workspace().boards.n1).toBeUndefined();
      expect(server.shares.get('sbad')!.data).toBe(data);
    });

    it(`${kind}: someone new opening its link is taken off it again; its owner isn’t`, async () => {
      await server.server.createShare(dan, 'sbad', 'n1', 'badkey', data, 'dan-page');
      for (const who of [person('carol'), dan]) {
        const page = watchedDevice(who);
        const joined = page.sharing.join('sbad', 'badkey');
        joined.catch(() => {});
        await settle();
        await expect(joined).rejects.toThrow();
        expect(page.leave).toHaveBeenCalledTimes(who === dan ? 0 : 1);
      }
      expect(server.shares.get('sbad')!.people.map((p) => p.uid)).toEqual(['dan']);
      expect(server.shares.get('sbad')!.data).toBe(data);
    });

    it(`${kind}: one already opened here keeps its boards as they were`, async () => {
      const { bob, trip, shareId } = await together();
      const before = bob.store.workspace().boards[trip];
      await server.server.write(person('alice'), shareId, data, 'alice-other-page', server.shares.get(shareId)!.rev);
      await settle();
      expect(bob.store.workspace().boards[trip]).toEqual(before);
      expect(bob.sharing.isShared(trip)).toBe(true);
    });
  }

  it('someone it is already on this page’s list of isn’t taken off it by opening its link', async () => {
    await server.server.createShare(dan, 'sbad', 'n1', 'badkey', 'not json {', 'dan-page');
    await server.server.join(person('carol'), 'sbad', 'badkey');
    const page = watchedDevice(person('carol'));
    await settle();
    const joined = page.sharing.join('sbad', 'badkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(page.leave).not.toHaveBeenCalled();
    expect(server.shares.get('sbad')!.people.map((p) => p.uid)).toEqual(['dan', 'carol']);
  });

  // Owner decision, 2026-10-18: only someone this link-open added is taken off again.
  it('someone already on it, opening its link on a new device before its shared-boards list loads, stays on it', async () => {
    await server.server.createShare(dan, 'sbad', 'n1', 'badkey', 'not json {', 'dan-page');
    await server.server.join(person('carol'), 'sbad', 'badkey');
    const page = watchedDevice(person('carol'), true);
    const joined = page.sharing.join('sbad', 'badkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(page.leave).not.toHaveBeenCalled();
    expect(server.shares.get('sbad')!.people.map((p) => p.uid)).toEqual(['dan', 'carol']);
  });

  it('someone new, opening its link on a new device before its shared-boards list loads, is still taken off it', async () => {
    await server.server.createShare(dan, 'sbad', 'n1', 'badkey', 'not json {', 'dan-page');
    const page = watchedDevice(person('carol'), true);
    const joined = page.sharing.join('sbad', 'badkey');
    joined.catch(() => {});
    await settle();
    await expect(joined).rejects.toThrow();
    expect(page.leave).toHaveBeenCalledTimes(1);
    expect(server.shares.get('sbad')!.people.map((p) => p.uid)).toEqual(['dan']);
  });
});

describe('a share never takes one of the person’s own boards (whole-app review H4, M2)', () => {
  const mallory = person('mallory');
  const named = (name: string): Board => ({ ...B.createBoard(), name });
  /** Bob's own boards online: home and "Real diary" (b_diary, an id a board card of his once showed). */
  const bobsOwn = () => serializeWorkspace({ home: 'home', boards: { home: named('Home'), b_diary: named('Real diary') } });

  /** `uid` opens the app on a new device, wired as src/sync/session.ts does; `own`: their own boards online. */
  async function newDevice(uid: string, own: string | null, storage = memoryStorage()) {
    const store = createStore(storage, (fn) => fn());
    let send: ((doc: RemoteDoc | null) => void) | null = null;
    const writes: RemoteDoc[] = [];
    const online: Remote = { watch: (onChange) => ((send = onChange), () => {}), write: (doc) => (writes.push(doc), Promise.resolve()) };
    let sharing: ReturnType<typeof startSharing> | null = null;
    const guard = ownBoardsGuard(store, online, (id) => sharing!.isShared(id), boardsInKeptShares(storage, uid), (ws, first) => sharing!.ownCopy(ws, first));
    let sync: ReturnType<typeof startSync> | null = null;
    const startOwn = () => {
      sync ??= startSync(store, guard.remote, { client: `${uid}-new`, onReady: () => {}, onError: () => {}, isShared: guard.isShared });
    };
    sharing = startSharing(store, server.backendFor(person(uid)), { client: `${uid}-new`, storage, onReady: () => (guard.known(), sync ? sync.sharedChanged() : startOwn()) });
    await settle();
    // Own sync has started (the shares are known): the person's own boards arrive.
    if (own) send!({ data: own, client: `${uid}-laptop` });
    await settle();
    const uploaded = () => (writes.length ? readWorkspace(writes.at(-1)!.data)!.ws : null);
    return { store, sharing, storage, uploaded, stop: () => (sharing!.stop(), sync?.stop()) };
  }

  it('on a new device, a share holding a board with the id of one of my own boards doesn’t take it', async () => {
    // Mallory's share, which Bob has, also holds a board with that id.
    await server.server.createShare(mallory, 'sm', 'mroot', 'k', serializeShare('mroot', { mroot: named('Trip'), b_diary: named('Fake diary') }), 'm');
    await server.server.join(person('bob'), 'sm', 'k');
    const d = await newDevice('bob', bobsOwn());
    d.store.renameBoard('Home!'); // any later change uploads
    await settle();
    expect(d.store.workspace().boards.b_diary?.name).toBe('Real diary');
    expect(d.uploaded()?.boards.b_diary?.name).toBe('Real diary');
    expect(d.sharing.isShared('b_diary')).toBe(false);
    // The rest of the share still works, and Mallory's board in it is left as it is online.
    expect(d.sharing.isShared('mroot')).toBe(true);
    expect(d.store.boardName('mroot')).toBe('Trip');
    expect(readWorkspace(server.shares.get('sm')!.data)!.ws.boards.b_diary.name).toBe('Fake diary');
    // Nor after a reload on that device.
    d.stop();
    d.store.flush();
    const again = device('bob', d.storage);
    await settle();
    expect(again.sharing.isShared('b_diary')).toBe(false);
    expect(again.store.workspace().boards.b_diary?.name).toBe('Real diary');
    again.sharing.stop();
  });

  it('nor after the page was closed on that new device before its own boards arrived', async () => {
    await server.server.createShare(mallory, 'sm', 'mroot', 'k', serializeShare('mroot', { mroot: named('Trip'), b_diary: named('Fake diary') }), 'm');
    await server.server.join(person('bob'), 'sm', 'k');
    const first = await newDevice('bob', null);
    first.stop();
    first.store.flush();
    const d = await newDevice('bob', bobsOwn(), first.storage);
    d.store.renameBoard('Home!');
    await settle();
    expect(d.store.workspace().boards.b_diary?.name).toBe('Real diary');
    expect(d.uploaded()?.boards.b_diary?.name).toBe('Real diary');
    expect(d.sharing.isShared('b_diary')).toBe(false);
    d.stop();
  });

  it('on a new device, a share whose starting board has the id of one of mine holds nothing there', async () => {
    await server.server.createShare(mallory, 'sm', 'b_diary', 'k', serializeShare('b_diary', { b_diary: named('Fake diary') }), 'm');
    await server.server.join(person('bob'), 'sm', 'k');
    const d = await newDevice('bob', bobsOwn());
    d.store.renameBoard('Home!');
    await settle();
    expect(d.store.workspace().boards.b_diary?.name).toBe('Real diary');
    expect(d.uploaded()?.boards.b_diary?.name).toBe('Real diary');
    expect(d.sharing.isShared('b_diary')).toBe(false);
    expect(readWorkspace(server.shares.get('sm')!.data)!.ws.boards.b_diary.name).toBe('Fake diary');
    d.stop();
  });

  it('whoever shared a board still has it shared on a new device while their own online copy still holds it', async () => {
    // Alice's own online copy is from before she shared "Trip" (with the board inside it) on another device.
    const trip = { ...named('Trip'), cards: { k1: createBoardCard('sub', 'k1') } };
    const own = serializeWorkspace({ home: 'home', boards: { home: named('Home'), trip, sub: named('Inside') } });
    await server.server.createShare(person('alice'), 'sa', 'trip', 'k', serializeShare('trip', { trip, sub: named('Inside') }), 'a');
    const d = await newDevice('alice', own);
    expect(d.sharing.isShared('trip')).toBe(true);
    expect(d.sharing.isShared('sub')).toBe(true);
    d.stop();
  });

  it('a board card copied from one shared board and pasted on another doesn’t move its board between shares', async () => {
    const alice = device('alice');
    await settle();
    // "Two" is shared first, then "One"; a board Y is made inside One once it is shared.
    const two = alice.store.newBoard();
    alice.store.renameBoard('Two');
    alice.store.addCard('note');
    const s2 = await alice.sharing.share(two);
    await settle();
    const one = alice.store.newBoard();
    alice.store.renameBoard('One');
    alice.store.addCard('note');
    const s1 = await alice.sharing.share(one);
    await settle();
    const y = alice.store.addBoardCard();
    expect(alice.sharing.shareOf(y)).toBe(s1);
    // Copy Y's board card on One and paste it on Two at once (before Y has reached One's share online).
    const card = Object.values(alice.store.getState().board.cards).find((c) => c.kind === 'board' && c.boardId === y)!;
    alice.store.select(card.id);
    alice.store.copySelection();
    alice.store.openBoard(two);
    alice.store.paste();
    await settle();
    const online = (id: string) => Object.keys(readWorkspace(server.shares.get(id)!.data)!.ws.boards);
    expect({ shareOfY: alice.sharing.shareOf(y), inOne: online(s1).includes(y), inTwo: online(s2).includes(y) }).toEqual({ shareOfY: s1, inOne: true, inTwo: false });
    alice.sharing.stop();
  });

  it('if deleteShare fails while an upload is in flight, later edits wait for the in-flight upload instead of running concurrently', async () => {
    const storage = memoryStorage();
    const store = createStore(storage, (fn) => fn());
    const real = server.backendFor(person('alice'));
    let releaseUpload!: () => void;
    let concurrent = 0;
    let maxConcurrent = 0;
    let firstUploadHeld = false;
    const wrapped = {
      ...real,
      updateShare: (id: string, combine: (latest: string) => string | null, client: string) => {
        concurrent++;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        if (!firstUploadHeld) {
          firstUploadHeld = true;
          return new Promise<{ data: string; rev: number }>((resolve, reject) => {
            releaseUpload = () => {
              real.updateShare(id, combine, client).then(
                (doc) => {
                  concurrent--;
                  resolve(doc);
                },
                (err) => {
                  concurrent--;
                  reject(err);
                },
              );
            };
          });
        }
        return real.updateShare(id, combine, client).finally(() => {
          concurrent--;
        });
      },
      deleteShare: () => Promise.reject(new Error('offline')),
    };
    const sharing = startSharing(store, wrapped, { client: 'alice-1', storage });
    await settle();
    const trip = store.newBoard();
    store.renameBoard('Trip');
    const shareId = await sharing.share(trip);
    await settle();

    // Start an upload and hold it in flight.
    store.renameBoard('Trip 1');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    expect(concurrent).toBe(1);

    // Queue a follow-up edit (`again = true`) before deleteShare fails while the first upload is still in flight.
    store.renameBoard('Trip 1b');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    expect(maxConcurrent).toBe(1);

    // deleteShare fails while that upload is still in flight.
    await expect(sharing.deleteShare(shareId)).rejects.toThrow('offline');

    // Once the first upload finishes, the queued edit (`Trip 1b`) uploads without any concurrent upload.
    releaseUpload();
    await settle();
    expect(maxConcurrent).toBe(1);
    expect(readWorkspace(server.shares.get(shareId)!.data)!.ws.boards[trip].name).toBe('Trip 1b');
    sharing.stop();
  });

  /** Alice's page whose uploads and delete can be held and then failed (no connection), one at a time. */
  async function heldBackend() {
    const storage = memoryStorage();
    const store = createStore(storage, (fn) => fn());
    const real = server.backendFor(person('alice'));
    const states: string[] = [];
    const held = { upload: false, del: false };
    let failUpload: (() => void) | null = null;
    let failDelete: (() => void) | null = null;
    const offline = { code: 'unavailable' };
    const wrapped = {
      ...real,
      updateShare: (id: string, combine: (latest: string) => string | null, client: string) =>
        held.upload
          ? new Promise<{ data: string; rev: number }>((_, reject) => {
              held.upload = false;
              failUpload = () => reject(offline);
            })
          : real.updateShare(id, combine, client),
      deleteShare: (id: string, ownerUid: string) =>
        held.del
          ? new Promise<void>((_, reject) => {
              failDelete = () => reject(new Error('offline'));
            })
          : real.deleteShare(id, ownerUid),
    };
    const sharing = startSharing(store, wrapped, { client: 'alice-held', storage, onSaveState: (st) => states.push(st) });
    await settle();
    const trip = store.newBoard();
    store.renameBoard('Trip');
    const shareId = await sharing.share(trip);
    await settle();
    return { store, sharing, states, held, trip, shareId, failUpload: () => failUpload!(), failDelete: () => failDelete!() };
  }
  const onlineName = (shareId: string, boardId: string) => readWorkspace(server.shares.get(shareId)!.data)!.ws.boards[boardId].name;

  it('an upload that fails for no connection while a delete is on its way is tried again once the delete fails (no false Saved)', async () => {
    const h = await heldBackend();
    h.held.upload = true;
    h.store.renameBoard('Trip 2');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    h.held.del = true;
    const deleting = h.sharing.deleteShare(h.shareId);
    h.failUpload();
    await vi.advanceTimersByTimeAsync(0);
    // Still owed while the delete is on its way: not "saved".
    expect(h.states.at(-1)).toBe('saving');
    h.failDelete();
    await expect(deleting).rejects.toThrow('offline');
    // The change hasn't reached the server: never "saved" until it has.
    expect(h.states.at(-1)).not.toBe('saved');
    await settle();
    await vi.advanceTimersByTimeAsync(10000);
    expect(onlineName(h.shareId, h.trip)).toBe('Trip 2');
    expect(h.states.at(-1)).toBe('saved');
    h.sharing.stop();
  });

  it('a change made while a delete is on its way is sent once the delete fails (no false Saved)', async () => {
    const h = await heldBackend();
    h.held.del = true;
    const deleting = h.sharing.deleteShare(h.shareId);
    h.store.renameBoard('Trip 3');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 10);
    expect(h.states.at(-1)).toBe('saving');
    h.failDelete();
    await expect(deleting).rejects.toThrow('offline');
    expect(h.states.at(-1)).not.toBe('saved');
    await settle();
    expect(onlineName(h.shareId, h.trip)).toBe('Trip 3');
    expect(h.states.at(-1)).toBe('saved');
    h.sharing.stop();
  });

  it('a change still waiting to be sent when Delete is clicked is sent once the delete fails', async () => {
    const h = await heldBackend();
    h.store.renameBoard('Trip 4');
    h.held.del = true;
    const deleting = h.sharing.deleteShare(h.shareId);
    h.failDelete();
    await expect(deleting).rejects.toThrow('offline');
    expect(h.states.at(-1)).not.toBe('saved');
    await settle();
    expect(onlineName(h.shareId, h.trip)).toBe('Trip 4');
    expect(h.states.at(-1)).toBe('saved');
    h.sharing.stop();
  });
});

describe('a share deleted while the page was closed, noticed as a refusal (job share-delete-notes)', () => {
  // The real server refuses to read a share that is gone (only the people on it may read it, and
  // their records go with it); the pretend server says "gone" instead. This page sees the refusal.
  // `always`: refused even while the share is there (a refusal for another reason). `unknown`: the
  // server can't be asked whether it is still there (offline, say).
  function refusingDevice(uid: string, storage: ReturnType<typeof memoryStorage>, how: { always?: boolean; unknown?: boolean } = {}) {
    const store = createStore(storage, (fn) => fn());
    const notices: string[] = [];
    const real = server.backendFor(person(uid));
    const watchShare: typeof real.watchShare = (id, onChange, onError) => {
      if (server.shares.has(id) && !how.always) return real.watchShare(id, onChange, onError);
      const t = setTimeout(() => onError(Object.assign(new Error('refused'), { code: 'permission-denied' })));
      return () => clearTimeout(t);
    };
    const stillThere: typeof real.stillThere = how.unknown ? async () => Promise.reject(new Error('offline')) : real.stillThere;
    const leave = vi.fn(real.leave);
    const sharing = startSharing(store, { ...real, watchShare, stillThere, leave }, { client: `${uid}-page-again`, storage, onNotice: (t) => notices.push(t) });
    return { store, sharing, notices, leave };
  }

  for (const unknown of [false, true]) {
    it(`its owner refused while it ${unknown ? 'may still be there (can’t be asked)' : 'is still there'}: left alone, not to Trash, no clean-up, no note`, async () => {
      const { alice, trip, shareId } = await aliceShares();
      alice.sharing.stop();
      alice.store.flush();
      const again = refusingDevice('alice', alice.storage, { always: true, unknown });
      await settle();
      expect(again.notices).toEqual([]);
      expect(again.store.workspace().boards[trip]).toBeDefined();
      expect(again.store.workspace().trash?.[trip]).toBeUndefined();
      expect(again.leave).not.toHaveBeenCalled();
      expect(again.sharing.shareOf(trip)).toBe(shareId);
      expect(server.shares.get(shareId)!.people.map((p) => p.uid)).toEqual(['alice']);
    });
  }

  it('its owner isn’t told it is no longer shared with them; it goes to Trash and off the list, as for any delete', async () => {
    const { alice, trip, shareId } = await aliceShares();
    alice.sharing.stop();
    alice.store.flush();
    // The delete left waiting on the device goes once the page is closed; its list entry, taken off
    // only after that write answers, stays.
    server.shares.delete(shareId);
    const again = refusingDevice('alice', alice.storage);
    await settle();
    expect(again.notices).toEqual([]);
    expect(again.store.workspace().boards[trip]).toBeUndefined();
    expect(again.store.workspace().trash?.[trip]).toBeDefined();
    expect(shareInfo(again.store)).toEqual([]);
    expect(again.sharing.shareOf(trip)).toBeNull();
  });

  it('someone it was shared with is still told it is no longer shared with them', async () => {
    const { alice, bob, trip, shareId } = await together();
    bob.sharing.stop();
    bob.store.flush();
    await alice.sharing.deleteShare(shareId);
    await settle();
    const again = refusingDevice('bob', bob.storage);
    await settle();
    expect(again.notices).toEqual(['“Trip” is no longer shared with you.']);
    expect(again.store.workspace().boards[trip]).toBeUndefined();
    expect(shareInfo(again.store)).toEqual([]);
  });
});

describe('a share whose starting board has the name of something every object has (Gemini review, 2026-12-29)', () => {
  it('can’t be used, and the person’s other shared boards work as usual', async () => {
    const dan = person('dan');
    const data = serializeShare('n1', { n1: { ...B.createBoard(), name: 'Good' } });
    await server.server.createShare(dan, 'sbad', 'toString', 'k1', data, 'dan-page');
    await server.server.createShare(dan, 'sgood', 'n1', 'k2', data, 'dan-page');
    await server.server.join(person('bob'), 'sbad', 'k1');
    await server.server.join(person('bob'), 'sgood', 'k2');
    const bob = device('bob');
    await settle();
    expect(bob.store.getState().ui.sharesKnown).toBe(true);
    expect(bob.store.boardName('n1')).toBe('Good');
    expect(bob.store.getState().ui.shares.map((s) => s.id)).toEqual(['sgood']);
    // Changing it still reaches everyone.
    bob.store.openBoard('n1');
    bob.store.addCard('note');
    await settle();
    expect(Object.keys(readWorkspace(server.shares.get('sgood')!.data)!.ws.boards.n1.cards)).toHaveLength(1);
  });

  it('nor by the person who shared it, on a new device', async () => {
    const bob = person('bob');
    const data = serializeShare('n1', { n1: { ...B.createBoard(), name: 'Good' } });
    await server.server.createShare(bob, 'sbad', 'toString', 'k1', data, 'bob-page');
    await server.server.createShare(bob, 'sgood', 'n1', 'k2', data, 'bob-page');
    const other = device('bob');
    await settle();
    expect(other.store.getState().ui.sharesKnown).toBe(true);
    expect(other.store.boardName('n1')).toBe('Good');
    expect(other.store.getState().ui.shares.map((s) => s.id)).toEqual(['sgood']);
  });
});

// Check of pull request 423 (Gemini review, 2026-12-29): wired as src/sync/session.ts does, with the server's list of
// shares never answering (no connection), so own-board sync runs before it is known which boards are shared.
describe('boards made or brought back offline, with a shared board open from this device', () => {
  /** Bob's page opened again, with the online copy of his own boards as it was (`before`). */
  function offlinePage(storage: ReturnType<typeof memoryStorage>, before: string) {
    const store = createStore(storage, (fn) => fn());
    const writes: string[][] = [];
    let send: (doc: RemoteDoc | null) => void = () => {};
    const online: Remote = { watch: (on) => ((send = on), () => {}), write: (doc) => (writes.push(Object.keys(readWorkspace(doc.data)!.ws.boards)), Promise.resolve()) };
    const sharing: ReturnType<typeof startSharing> = startSharing(store, { ...server.backendFor(person('bob')), watchMyShares: () => () => {} }, { client: 'again', storage });
    const guard = ownBoardsGuard(store, online, (id) => sharing.isShared(id), boardsInKeptShares(storage, 'bob'), (ws, first) => sharing.ownCopy(ws, first));
    startSync(store, guard.remote, { client: 'again', onReady: () => {}, onError: () => {}, isShared: guard.isShared, onOwn: guard.own });
    send({ data: before, client: 'phone' });
    return { store, sharing, writes };
  }
  /** What Bob's own boards look like online: everything of his but the shared ones. */
  const ownOnline = (bob: ReturnType<typeof device>) => {
    const ws = bob.store.workspace();
    return serializeWorkspace({ ...ws, boards: Object.fromEntries(Object.entries(ws.boards).filter(([id]) => !bob.sharing.isShared(id))) });
  };
  const cardFor = (s: Store, on: string, id: string) => Object.values(s.workspace().boards[on].cards).find((c) => c.kind === 'board' && c.boardId === id)!.id;
  const close = (bob: ReturnType<typeof device>) => {
    const before = ownOnline(bob);
    bob.sharing.stop();
    bob.store.flush();
    server.control.offline = true;
    return offlinePage(bob.storage, before);
  };

  it('a board of theirs restored from Trash, whose only card was on the shared board, is saved as theirs', async () => {
    const { bob, trip } = await together();
    const { home } = bob.store.getState().boards;
    bob.store.openBoard(home);
    const old = bob.store.addBoardCard();
    expect(bob.store.copySelection()).toBe(true);
    bob.store.openBoard(old);
    bob.store.renameBoard('Old');
    bob.store.openBoard(trip);
    expect(bob.store.paste()).toBe(true);
    bob.store.openBoard(home);
    bob.store.deleteCard(cardFor(bob.store, home, old));
    await settle();
    bob.store.deleteBoard(old);
    await settle();
    const again = close(bob);
    expect(again.store.workspace().trash?.[old]).toBeDefined();
    expect(again.store.restoreTrashedBoard(old)).toBeUndefined();
    await settle();
    expect(again.store.boardName(old)).toBe('Old');
    expect(again.sharing.isShared(old)).toBe(false);
    expect(again.writes.at(-1)).toContain(old);
    expect(again.writes.at(-1)).not.toContain(trip);
  });

  it('a board made on their own board, whose card is then moved onto the shared board, is saved as theirs', async () => {
    const { bob, trip } = await together();
    const { store, sharing, writes } = close(bob);
    const { home } = store.getState().boards;
    store.openBoard(home);
    const mine = store.addBoardCard();
    expect(store.copySelection()).toBe(true);
    store.deleteSelection();
    store.openBoard(trip);
    expect(store.paste()).toBe(true);
    store.openBoard(mine);
    store.renameBoard('Mine');
    await settle();
    expect(sharing.isShared(mine)).toBe(false);
    expect(writes.at(-1)).toContain(mine);
    expect(writes.at(-1)).not.toContain(trip);
  });

  it('a board made on the shared board belongs to the share: never saved with their own', async () => {
    const { bob, trip } = await together();
    const { store, sharing, writes } = close(bob);
    const { home } = store.getState().boards;
    store.openBoard(trip);
    const inside = store.addBoardCard();
    store.openBoard(inside);
    store.renameBoard('Part of the trip');
    store.openBoard(home);
    store.addCard('note');
    await settle();
    expect(sharing.isShared(inside)).toBe(true);
    expect(writes.length).toBeGreaterThan(0);
    for (const ids of writes) expect(ids).toEqual([home]);
  });
});

// An older copy of the app left open in another tab writes the boards it still holds over this device's save, beside
// the newer agreed version of a share. Read as this person's changes, what it lacks would be deleted for everyone
// (independent check of PR 475, underline / version 9).
describe('a save on this device written by an older version of the app', () => {
  async function staleReload(version: number) {
    const { alice, trip, shareId } = await aliceShares();
    const before = serializeWorkspace(alice.store.workspace());
    alice.store.addCard('note');
    await settle();
    alice.sharing.stop();
    alice.store.flush();
    alice.storage.data.set(BOARD_KEY, asVersion(before, version));
    const versions = localVersionStore(memoryStorage());
    const again = device('alice', alice.storage, versions);
    await settle();
    return { again, trip, shareId, versions };
  }

  it('takes the share’s copy, deletes nothing online, and keeps the older save in Version history', async () => {
    const { again, trip, shareId, versions } = await staleReload(WORKSPACE_VERSION - 1);
    expect(notes(again.store, trip)).toHaveLength(2);
    expect(Object.values(readShare(server.shares.get(shareId)!.data)!.boards[trip].cards).filter((c) => c.kind === 'note')).toHaveLength(2);
    const [kept] = await versions.list();
    expect(Object.values(readWorkspace((await versions.get(kept.id))!)!.ws.boards[trip].cards).filter((c) => c.kind === 'note')).toHaveLength(1);
  });

  it('a save by this version is still read as changes made here', async () => {
    const { again, trip } = await staleReload(WORKSPACE_VERSION);
    expect(notes(again.store, trip)).toHaveLength(1);
  });
});
