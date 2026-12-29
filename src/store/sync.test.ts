import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { addCard, createBoard } from '../model/board';
import { createCard } from '../model/cards';
import { BOARD_KEY, serializeBoard } from '../model/persist';
import { journalRich, type Rich } from '../model/richText';
import type { NoteCard } from '../model/types';
import { contentHash, type VersionMeta } from '../model/versions';
import { readWorkspace, serializeWorkspace, WORKSPACE_VERSION } from '../model/workspace';
import { createStore, type Store } from './store';
import { claimDevice, OWNER_KEY, parkedKey } from './account';
import { baseKey, ownBoardsGuard, sharesKey } from './sharing';
import { DELETING_WAIT_MS, ONLINE_LIMIT, startSync, SYNC_DELAY, type Remote, type RemoteDoc } from './sync';

/** A pretend online copy: tests decide when versions arrive. */
function fakeRemote() {
  let listener: ((doc: RemoteDoc | null) => void) | null = null;
  const writes: RemoteDoc[] = [];
  /** When true, uploads fail (as Firestore does past its size limit or when rules refuse). */
  const control = { fail: false };
  const remote: Remote = {
    watch(onChange) {
      listener = onChange;
      return () => {
        listener = null;
      };
    },
    write: (doc) => {
      writes.push(doc);
      return control.fail ? Promise.reject(new Error('refused')) : Promise.resolve();
    },
  };
  return { remote, writes, control, send: (doc: RemoteDoc | null) => listener?.(doc), watching: () => listener !== null };
}

function boardJson(name: string) {
  return serializeBoard({ ...createBoard(), name });
}

/** Lets a finished or failed upload be noticed. */
async function settled() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

function setup() {
  const store = createStore(null, (fn) => fn());
  const fake = fakeRemote();
  const onReady = vi.fn();
  const onError = vi.fn();
  const onSaveState = vi.fn();
  const sync = startSync(store, fake.remote, { client: 'me', onReady, onError, onSaveState });
  return { store, fake, onReady, onError, onSaveState, sync };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('board sync', () => {
  it('uses the online board when there is one', () => {
    const { store, fake, onReady } = setup();
    store.renameBoard('Only on this device');
    fake.send({ data: boardJson('From the cloud'), client: 'laptop' });
    expect(store.getState().board.name).toBe('From the cloud');
    expect(onReady).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toEqual([]);
  });

  it("uploads this device's board when there is no online copy yet", () => {
    const { store, fake, onReady } = setup();
    store.renameBoard('My board');
    fake.send(null);
    expect(onReady).toHaveBeenCalledOnce();
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.name).toBe('My board');
    expect(fake.writes[0].client).toBe('me');
  });

  it('uploads changes shortly after they stop, as one write', () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('S');
    store.renameBoard('Sh');
    store.renameBoard('Shop');
    expect(fake.writes).toEqual([]);
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.name).toBe('Shop');
  });

  it('does not upload before the online copy has been checked', () => {
    const { store, fake } = setup();
    store.renameBoard('Too early');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('shows changes made on another device and does not send them back', () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    fake.send({ data: boardJson('Renamed on laptop'), client: 'laptop' });
    expect(store.getState().board.name).toBe('Renamed on laptop');
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toEqual([]);
  });

  it('ignores its own uploads coming back', () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('Mine');
    vi.advanceTimersByTime(SYNC_DELAY);
    store.renameBoard('Mine, newer');
    fake.send(fake.writes[0]);
    expect(store.getState().board.name).toBe('Mine, newer');
  });

  it('a change from another device starts undo afresh', async () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('Local edit');
    expect(store.getState().ui.canUndo).toBe(true);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    fake.send({ data: boardJson('From phone'), client: 'phone' });
    expect(store.getState().ui.canUndo).toBe(false);
    store.undo();
    expect(store.getState().board.name).toBe('From phone');
  });

  it('waits until a drag is over before showing a change from another device', async () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.addCard('note');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const id = store.getState().board.order[0];
    const card = store.getState().board.cards[id];
    store.startDrag('card', id, card.x, card.y);
    fake.send({ data: boardJson('From phone'), client: 'phone' });
    expect(store.getState().board.name).toBe('Start');
    store.cancelDrag();
    expect(store.getState().board.name).toBe('From phone');
  });

  it('flush uploads a waiting change straight away; stop stops everything', () => {
    const { store, fake, sync } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('Closing the tab');
    sync.flush();
    expect(fake.writes).toHaveLength(1);
    sync.stop();
    expect(fake.watching()).toBe(false);
    store.renameBoard('After stop');
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
  });
  it('does not send a change from another device back, even when saved with fields in another order', () => {
    const { fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    // A card recoloured on the laptop: its saved fields are in a different order than a fresh load gives.
    const card = { ...createCard('note', 'n1'), titleColor: 'lavender' as const };
    const board = addCard(createBoard(), card, { type: 'loose', x: 0, y: 0 });
    fake.send({ data: serializeBoard(board), client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('a drop made after another device saved is combined with that change, and is uploaded', async () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.addCard('note');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const writesBefore = fake.writes.length;
    const id = store.getState().board.order[0];
    const card = store.getState().board.cards[id];
    store.startDrag('card', id, card.x, card.y);
    store.moveDrag(card.x + 400, card.y + 400, null);
    fake.send({ data: serializeBoard({ ...store.getState().board, name: 'From phone' }), client: 'phone' });
    store.dropDrag(null);
    expect(store.getState().board.name).toBe('From phone');
    const moved = store.getState().board.cards[id];
    expect(moved.x).toBeGreaterThan(card.x + 300);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes.length).toBe(writesBefore + 1);
    const last = JSON.parse(fake.writes.at(-1)!.data).boards.home;
    expect(last.cards[id].x).toBe(moved.x);
    expect(last.name).toBe('From phone');
  });

  it('a change not yet uploaded is kept and sent when another device saves meanwhile', () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('Typed here');
    vi.advanceTimersByTime(SYNC_DELAY / 4);
    fake.send({ data: boardJson('From phone'), client: 'phone' });
    expect(store.getState().board.name).toBe('Typed here');
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.name).toBe('Typed here');
  });

  it('an online board it cannot read is never replaced or overwritten', () => {
    const { store, fake, onError } = setup();
    store.renameBoard('On this device');
    fake.send({ data: '{corrupt', client: 'laptop' });
    expect(onError).toHaveBeenCalledOnce();
    expect(store.getState().board.name).toBe('On this device');
    store.renameBoard('Still typing');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('a newer-version board from another device is not shown or overwritten', () => {
    const { store, fake, onError } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    fake.send({ data: JSON.stringify({ version: 99, board: { name: 'Future' } }), client: 'phone' });
    expect(onError).toHaveBeenCalledOnce();
    expect(store.getState().board.name).toBe('Start');
    store.renameBoard('Local edit');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('once stopped (signed out, another person), an upload refused afterwards isn’t reported (job 172)', async () => {
    const { store, fake, onSaveState, sync } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    fake.control.fail = true;
    store.renameBoard('Last change');
    sync.flush();
    onSaveState.mockClear();
    sync.stop();
    await settled();
    expect(fake.writes).toHaveLength(1);
    expect(onSaveState).not.toHaveBeenCalled();
  });

  it('reports a failed upload, retries with the next change, and clears the report once saved', async () => {
    const { store, fake, onSaveState } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    fake.control.fail = true;
    store.renameBoard('Too big');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    fake.control.fail = false;
    store.renameBoard('Smaller');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(fake.writes).toHaveLength(2);
    expect(JSON.parse(fake.writes[1].data).boards.home.name).toBe('Smaller');
    expect(onSaveState).toHaveBeenLastCalledWith('saved');
  });

  it('while an upload has failed, a version from another device does not replace the unsaved board', async () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    fake.control.fail = true;
    store.renameBoard('Only here');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    // Firestore puts its copy back after a refused write; that must not wipe this device's board.
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    expect(store.getState().board.name).toBe('Only here');
  });

  it('reports saving while a change waits to upload, and saved once it is online', async () => {
    const { store, fake, onSaveState } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.renameBoard('Typing');
    expect(onSaveState).toHaveBeenLastCalledWith('saving');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('saved');
  });
});

describe('syncing several boards (owner request)', () => {
  it('uploads every board together, and opening another board uploads nothing', async () => {
    const { store, fake, onSaveState } = setup();
    fake.send(null);
    const home = store.getState().boards.open;
    const id = store.newBoard();
    store.renameBoard('Second');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const sent = JSON.parse(fake.writes[fake.writes.length - 1].data);
    expect(sent.version).toBe(WORKSPACE_VERSION);
    expect(Object.keys(sent.boards).sort()).toEqual([home, id].sort());
    const writes = fake.writes.length;
    onSaveState.mockClear();
    store.openBoard(home);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes).toHaveLength(writes);
    expect(onSaveState).not.toHaveBeenCalledWith('saving');
  });

  it('boards from another device replace these, keeping the open board open', async () => {
    const { store, fake } = setup();
    fake.send(null);
    const home = store.getState().boards.open;
    const id = store.newBoard();
    store.renameBoard('Mine');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    fake.send({ data: serializeWorkspace({ home, boards: { [home]: createBoard(), [id]: { ...createBoard(), name: 'Renamed on the phone' } } }), client: 'phone' });
    expect(store.getState().boards.open).toBe(id);
    expect(store.getState().board.name).toBe('Renamed on the phone');
  });

  it('a single board from an older version of the app only replaces the home board; other boards are kept', async () => {
    const { store, fake } = setup();
    fake.send(null);
    const home = store.getState().boards.open;
    const id = store.newBoard();
    store.renameBoard('Kept');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    fake.send({ data: boardJson('Old app'), client: 'old phone' });
    expect(store.boardName(home)).toBe('Old app');
    expect(store.boardName(id)).toBe('Kept');
    expect(store.getState().boards.open).toBe(id);
  });
});

describe('review fixes: several boards (2026-10-05)', () => {
  it("on first sign-in an older single online board replaces this device's boards (another account's boards aren't taken along)", () => {
    const { store, fake } = setup();
    store.newBoard();
    store.renameBoard('Someone else’s');
    fake.send({ data: boardJson('Mine online'), client: 'laptop' });
    expect(Object.keys(store.getState().boards.others)).toHaveLength(0);
    expect(store.getState().board.name).toBe('Mine online');
  });
});

describe('shared boards (owner request: editing together)', () => {
  function sharedSetup() {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const shared = new Set<string>();
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), isShared: (id) => shared.has(id) });
    fake.send(null);
    return { store, fake, shared };
  }

  it('a shared board is not uploaded with the person’s own boards', async () => {
    const { store, fake, shared } = sharedSetup();
    const trip = store.newBoard();
    store.renameBoard('Trip');
    shared.add(trip);
    store.newBoard();
    store.renameBoard('Diary');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const sent = JSON.parse(fake.writes.at(-1)!.data);
    expect(Object.keys(sent.boards)).not.toContain(trip);
    expect(Object.values(sent.boards).map((b) => (b as { name: string }).name)).toContain('Diary');
  });

  it('the person’s boards arriving from another device leave the shared boards as they are', async () => {
    const { store, fake, shared } = sharedSetup();
    const home = store.getState().boards.open;
    const trip = store.newBoard();
    store.renameBoard('Trip');
    shared.add(trip);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    // The other device still has an old copy of Trip among its own boards: it is ignored.
    fake.send({ data: serializeWorkspace({ home, boards: { [home]: { ...createBoard(), name: 'Home on phone' }, [trip]: { ...createBoard(), name: 'Old trip' } } }), client: 'phone' });
    expect(store.boardName(home)).toBe('Home on phone');
    expect(store.boardName(trip)).toBe('Trip');
    expect(store.getState().boards.open).toBe(trip);
  });
});

describe('review fixes: shared boards (2026-10-05)', () => {
  it('a board just shared is taken out of the person’s own online copy straight away', async () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const shared = new Set<string>();
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), isShared: (id) => shared.has(id) });
    fake.send(null);
    const trip = store.newBoard();
    store.renameBoard('Trip');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(Object.keys(JSON.parse(fake.writes.at(-1)!.data).boards)).toContain(trip);
    // Shared now: nothing else changes on the person's boards.
    shared.add(trip);
    store.setShares([{ id: 's1', root: trip, boards: [trip], owner: true, ownerUid: 'me', people: [], links: { edit: 'k', comment: null, view: null, roles: false } }], true);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(Object.keys(JSON.parse(fake.writes.at(-1)!.data).boards)).not.toContain(trip);
  });
});

describe('code review fixes: shared boards and a drag (2026-10-06)', () => {
  it('a change in which boards are shared, mid-drag, doesn’t send this device’s older boards over a newer version', async () => {
    const { store, fake } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.addCard('note');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const sent = fake.writes.length;
    const id = store.getState().board.order[0];
    const card = store.getState().board.cards[id];
    store.startDrag('card', id, card.x, card.y);
    fake.send({ data: boardJson('From phone'), client: 'phone' });
    store.setShares([{ id: 's1', root: 'x', boards: [], owner: true, ownerUid: 'me', people: [], links: { edit: 'k', comment: null, view: null, roles: false } }], true);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes.length).toBe(sent);
    store.cancelDrag();
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(store.getState().board.name).toBe('From phone');
    expect(fake.writes.slice(sent).every((w) => w.data.includes('From phone'))).toBe(true);
  });
});

describe('main session check fixes (2026-10-06)', () => {
  it('a change made mid-drag while a newer version waits is kept and uploaded, and the note settles', async () => {
    const { store, fake, onSaveState } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    store.addCard('note');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    const id = store.getState().board.order[0];
    const card = store.getState().board.cards[id];
    store.startDrag('card', id, card.x, card.y);
    fake.send({ data: boardJson('From phone'), client: 'phone' });
    // A change that lands while the drag goes on (as a resize or an item drag can make).
    store.renameBoard('Changed mid-drag');
    expect(store.getState().ui.drag).not.toBeNull();
    vi.advanceTimersByTime(SYNC_DELAY);
    store.cancelDrag();
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(store.getState().board.name).toBe('Changed mid-drag');
    expect(JSON.parse(fake.writes.at(-1)!.data).boards.home.name).toBe('Changed mid-drag');
    expect(onSaveState).toHaveBeenLastCalledWith('saved');
  });

  it('a new list of people on a shared board isn’t a change to upload', () => {
    const { store, fake, onSaveState } = setup();
    fake.send({ data: boardJson('Start'), client: 'laptop' });
    const share = { id: 's1', root: 'x', boards: ['x'], owner: true, ownerUid: 'me', people: [], links: { edit: 'k', comment: null, view: null, roles: false } };
    store.setShares([share], true);
    vi.advanceTimersByTime(SYNC_DELAY);
    const writes = fake.writes.length;
    onSaveState.mockClear();
    store.setShares([{ ...share, people: [{ uid: 'bob', name: 'Bob', photo: null, role: 'edit' as const }] }], true);
    store.setShares([{ ...share, links: { edit: null, comment: null, view: null, roles: false } }], true);
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(onSaveState).not.toHaveBeenCalledWith('saving');
    expect(fake.writes.length).toBe(writes);
  });

  describe('before the shared boards are known', () => {
    /** A board kept here that came with a share (in a share's data kept on the device), and one that didn't. */
    function unknownSetup() {
      const store = createStore(null, (fn) => fn());
      const home = store.getState().boards.home;
      const fake = fakeRemote();
      const shared = new Set<string>();
      const local = store.newBoard();
      store.renameBoard('Maybe shared');
      const stray = store.newBoard();
      store.renameBoard('Left on this device');
      store.openBoard(home);
      // The sharing module tells sync which boards may be shared (src/store/sharing.ts).
      const guard = ownBoardsGuard(store, fake.remote, (id) => shared.has(id), new Set([local]));
      const own = startSync(store, guard.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), isShared: guard.isShared });
      const sync = {
        sharesKnown() {
          guard.known();
          own.sharedChanged();
        },
      };
      return { store, home, fake, shared, local, stray, sync };
    }
    const sentIds = (fake: ReturnType<typeof fakeRemote>) => Object.keys(JSON.parse(fake.writes.at(-1)!.data).boards).sort();

    it('a board that came with a share is neither dropped nor uploaded as the person’s own; the online copy still wins over other boards', () => {
      const { store, home, fake, local, stray } = unknownSetup();
      fake.send({ data: serializeWorkspace({ home, boards: { [home]: { ...createBoard(), name: 'Home online' } } }), client: 'phone' });
      expect(store.boardName(local)).toBe('Maybe shared');
      expect(store.workspace().boards[stray]).toBeUndefined();
      store.renameBoard('Home edited');
      vi.advanceTimersByTime(SYNC_DELAY);
      expect(sentIds(fake)).toEqual([home]);
    });

    it('with no online copy yet, this device’s boards are uploaded, but not one that came with a share', () => {
      const { fake, home, stray } = unknownSetup();
      fake.send(null);
      expect(sentIds(fake)).toEqual([home, stray].sort());
    });

    // (Held back too until 2026-12-29: one made offline was then gone once the page closed. See sync-two-devices.test.ts.)
    it('a board made here meanwhile is the person’s own: it is uploaded', () => {
      const { store, fake, home } = unknownSetup();
      fake.send({ data: serializeWorkspace({ home, boards: { [home]: createBoard() } }), client: 'phone' });
      const fresh = store.newBoard();
      store.renameBoard('Fresh');
      vi.advanceTimersByTime(SYNC_DELAY);
      expect(sentIds(fake)).toEqual([home, fresh].sort());
    });

    it('once known: uploaded if it is the person’s own, kept apart if shared', async () => {
      const a = unknownSetup();
      a.fake.send(null);
      a.sync.sharesKnown();
      await vi.advanceTimersByTimeAsync(SYNC_DELAY);
      expect(sentIds(a.fake)).toContain(a.local);

      const b = unknownSetup();
      b.fake.send(null);
      b.shared.add(b.local);
      b.sync.sharesKnown();
      b.store.renameBoard('Home edited');
      await vi.advanceTimersByTimeAsync(SYNC_DELAY);
      expect(sentIds(b.fake)).not.toContain(b.local);
      expect(b.store.boardName(b.local)).toBe('Maybe shared');
    });

    it('a board in the online copy that another device deleted still goes from here', () => {
      const { store, home, fake } = unknownSetup();
      const diary = { ...createBoard(), name: 'Diary' };
      fake.send({ data: serializeWorkspace({ home, boards: { [home]: createBoard(), d1: diary } }), client: 'phone' });
      expect(store.boardName('d1')).toBe('Diary');
      fake.send({ data: serializeWorkspace({ home, boards: { [home]: createBoard() } }), client: 'phone' });
      expect(store.workspace().boards.d1).toBeUndefined();
    });
  });

  it('a drop that changes only a shared board doesn’t throw away a newer version of the person’s own boards', () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const home = store.getState().boards.home;
    const trip = store.newBoard();
    store.renameBoard('Trip');
    store.addCard('note');
    const shared = new Set([trip]);
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), isShared: (id) => shared.has(id) });
    fake.send({ data: serializeWorkspace({ home, boards: { [home]: { ...createBoard(), name: 'Home' } } }), client: 'phone' });
    vi.advanceTimersByTime(SYNC_DELAY);
    const id = store.getState().board.order[0];
    const card = store.getState().board.cards[id];
    store.startDrag('card', id, card.x, card.y);
    store.moveDrag(card.x + 400, card.y + 400, null);
    fake.send({ data: serializeWorkspace({ home, boards: { [home]: { ...createBoard(), name: 'Home from phone' } } }), client: 'phone' });
    store.dropDrag(null);
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(store.boardName(home)).toBe('Home from phone');
    expect(fake.writes.every((w) => !w.data.includes('"Home"') || w.data.includes('Home from phone'))).toBe(true);
  });
});

// Job #63: an account deleted on another device. Its online boards vanish; this device must not
// put them back (its sign-in may stay valid for up to an hour), so it stops and says so.
describe('the account deleted on another device', () => {
  it('once the online boards that were there are gone, it stops syncing, uploads nothing more and reports it', () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onGone = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onGone });
    fake.send({ data: boardJson('Mine'), client: 'laptop' });
    fake.send(null);
    expect(onGone).toHaveBeenCalledOnce();
    store.renameBoard('Typed after');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('a first visit with no online boards yet, or an upload that was refused, is not taken for a deleted account', async () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    fake.control.fail = true;
    const onGone = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onGone });
    fake.send(null);
    await settled();
    fake.send(null);
    expect(onGone).not.toHaveBeenCalled();
  });
});

// Review 137-A H5: a page deleting the account first replaces the online boards with a marker
// ('started'), which the online rules hold every other page to (no board or version saved), and sets it
// to 'done' once everything else is gone.
describe('the account being deleted on another page', () => {
  const started = (name = 'Mine', client = 'laptop'): RemoteDoc => ({ data: boardJson(name), client, deleting: 'started' });
  const done = (client = 'laptop'): RemoteDoc => ({ data: '', client, deleting: 'done' });
  function open(first: RemoteDoc | null = { data: boardJson('Mine'), client: 'laptop' }) {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onGone = vi.fn();
    const onReady = vi.fn();
    const onSaveState = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady, onError: vi.fn(), onGone, onSaveState });
    fake.send(first);
    return { store, fake, onGone, onReady, onSaveState };
  }

  it('while it deletes, this page uploads nothing and isn’t told it is gone (the deleting may yet fail)', () => {
    const { store, fake, onGone, onSaveState } = open();
    fake.send(started());
    store.renameBoard('Typed meanwhile');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
    expect(onGone).not.toHaveBeenCalled();
    // Said plainly, not "Saving…" (review 181-A H1 c).
    expect(onSaveState).toHaveBeenLastCalledWith('held');
  });

  it('a change waiting here when it starts is kept, not replaced by the boards in the marker', () => {
    const { store, fake } = open();
    store.renameBoard('Typed before');
    fake.send(started('Mine'));
    expect(store.getState().board.name).toBe('Typed before');
  });

  it('a refused upload still shows as refused while it deletes', async () => {
    const { store, fake, onSaveState } = open();
    fake.control.fail = true;
    store.renameBoard('Refused');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    fake.send(started());
    store.renameBoard('Typed meanwhile');
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
  });

  it('a refused upload stays refused and keeps local boards if deleting fails and boards come back with no new edit', async () => {
    const { store, fake, onSaveState } = open();
    fake.control.fail = true;
    store.renameBoard('Refused');
    vi.advanceTimersByTime(SYNC_DELAY);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    fake.send(started());
    // Deleting failed and the server's older boards came back; this page's refused edit must stay.
    fake.send({ data: boardJson('Put back'), client: 'laptop' });
    expect(store.getState().board.name).toBe('Refused');
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
  });

  it('once it is done, this page is told (it then checks the sign-in), and still uploads nothing', () => {
    const { store, fake, onGone } = open();
    fake.send(started());
    fake.send(done());
    expect(onGone).toHaveBeenCalledOnce();
    store.renameBoard('Typed after');
    vi.advanceTimersByTime(DELETING_WAIT_MS * 2);
    expect(fake.writes).toEqual([]);
  });

  it('opened after it was done (a device that was closed or offline), it never uploads its boards again', () => {
    const { store, fake, onGone, onReady } = open(done());
    expect(onGone).toHaveBeenCalledOnce();
    expect(onReady).toHaveBeenCalledOnce();
    store.renameBoard('Typed after');
    vi.advanceTimersByTime(DELETING_WAIT_MS * 2);
    expect(fake.writes).toEqual([]);
  });

  it('opened while it deletes, the online boards in the marker show, and nothing is uploaded', () => {
    const store = createStore(null, (fn) => fn());
    store.renameBoard('Old copy on this device');
    const fake = fakeRemote();
    const onReady = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady, onError: vi.fn() });
    fake.send(started('Online'));
    expect(onReady).toHaveBeenCalledOnce();
    expect(store.getState().board.name).toBe('Online');
    store.renameBoard('Typed meanwhile');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('if the deleting failed and the boards came back, syncing goes on: a change made meanwhile is the newest and is uploaded', () => {
    const { store, fake } = open();
    fake.send(started());
    store.renameBoard('Typed meanwhile');
    fake.send({ data: boardJson('Put back'), client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].data).toContain('Typed meanwhile');
  });

  it('if the deleting failed and the boards came back, with nothing changed here, they show', () => {
    const { store, fake } = open();
    fake.send(started());
    fake.send({ data: boardJson('Put back'), client: 'laptop' });
    expect(store.getState().board.name).toBe('Put back');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('a marker left behind (the deleting page closed part-way) holds this page back only so long, then the boards go back online', () => {
    const { store, fake } = open();
    fake.send(started('Mine'));
    store.renameBoard('Typed meanwhile');
    vi.advanceTimersByTime(DELETING_WAIT_MS - 1);
    expect(fake.writes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].data).toContain('Typed meanwhile');
  });

  it('a marker only in this device’s offline copy never sends its boards: the server’s copy may be newer', () => {
    const { fake } = open(null);
    fake.writes.length = 0;
    fake.send({ ...started('Old'), cached: true });
    vi.advanceTimersByTime(DELETING_WAIT_MS * 2);
    expect(fake.writes).toEqual([]);
    // The server's copy: the boards are back (the deleting failed long ago).
    fake.send({ data: boardJson('Newer'), client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('a marker with no boards in it (there were none online) holds this page back without an error', () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onError = vi.fn();
    const onReady = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady, onError });
    fake.send({ data: '', client: 'laptop', deleting: 'started' });
    expect(onError).not.toHaveBeenCalled();
    expect(onReady).toHaveBeenCalledOnce();
    store.renameBoard('Typed');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
  });

  it('told it is done once, however often the marker comes again', () => {
    const { fake, onGone } = open();
    fake.send({ ...done(), cached: true });
    fake.send(done());
    fake.send(done());
    expect(onGone).toHaveBeenCalledOnce();
  });

  it('waits a little longer than the online rules hold the boards for (firestore.rules)', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    const minutes = Number(/updatedAt \+ duration\.value\((\d+), 'm'\)/.exec(rules)?.[1]);
    expect(minutes).toBeGreaterThan(0);
    expect(DELETING_WAIT_MS).toBeGreaterThan(minutes * 60_000);
    expect(DELETING_WAIT_MS).toBeLessThanOrEqual((minutes + 1) * 60_000);
  });

  it('this page’s own marker (its deleting failed, and syncing starts again here): its boards are uploaded, putting them back', () => {
    const store = createStore(null, (fn) => fn());
    store.renameBoard('Mine here');
    const fake = fakeRemote();
    const onGone = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onGone });
    fake.send(started('Older', 'me'));
    expect(onGone).not.toHaveBeenCalled();
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].data).toContain('Mine here');
  });
});

// Review 181-A H1: a marker left behind held a page's changes back, and closing or reloading that page
// threw them away (the marker's boards showed on the next open). Changes held back are now noted on the
// device (onHeld: a fingerprint of the online boards they were made on), and a page opened on those same
// boards keeps this device's copy and sends it once it may.
describe('changes held back while the account is being deleted elsewhere (181-A H1)', () => {
  const started = (name = 'Mine'): RemoteDoc => ({ data: boardJson(name), client: 'old-page', deleting: 'started' });
  function page(first: RemoteDoc | null, heldBase: string | null = null, from?: Store) {
    const store = createStore(null, (fn) => fn());
    if (from) store.replaceWorkspace(from.workspace());
    const fake = fakeRemote();
    const onSaveState = vi.fn();
    const onHeld = vi.fn();
    const onReady = vi.fn();
    const sync = startSync(store, fake.remote, { client: crypto.randomUUID(), onReady, onError: vi.fn(), onSaveState, heldBase, onHeld });
    fake.send(first);
    return { store, fake, onSaveState, onHeld, onReady, sync };
  }
  /** A first page, opened on a marker left behind, where the person typed: the fingerprint it noted. */
  function typedWhileHeld() {
    const first = page(started());
    first.store.renameBoard('Typed while held');
    expect(first.onHeld).toHaveBeenCalledTimes(1);
    const base = first.onHeld.mock.calls[0][0] as string;
    expect(base).toEqual(expect.any(String));
    first.sync.stop();
    return { first, base };
  }

  it('changes held back are noted once, and the note says so plainly', () => {
    const { first } = typedWhileHeld();
    expect(first.onSaveState).toHaveBeenLastCalledWith('held');
    expect(first.fake.writes).toEqual([]);
  });

  it('nothing is noted, nor said, when nothing was changed here', () => {
    const { onHeld, onSaveState } = page(started());
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(onHeld).not.toHaveBeenCalled();
    expect(onSaveState).not.toHaveBeenCalledWith('held');
  });

  it('the next page, opened on the same marker, keeps this device’s copy and sends it once the marker is taken to be left behind', async () => {
    const { first, base } = typedWhileHeld();
    const next = page(started(), base, first.store);
    expect(next.onReady).toHaveBeenCalledOnce();
    expect(next.store.getState().board.name).toBe('Typed while held');
    expect(next.onSaveState).toHaveBeenLastCalledWith('held');
    vi.advanceTimersByTime(DELETING_WAIT_MS - 1);
    expect(next.fake.writes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(next.fake.writes).toHaveLength(1);
    expect(next.fake.writes[0].data).toContain('Typed while held');
    await settled();
    expect(next.onHeld).toHaveBeenLastCalledWith(null);
    expect(next.onSaveState).toHaveBeenLastCalledWith('saved');
  });

  it('the next page, opened once the same boards are back online (the deleting failed), sends this device’s copy', () => {
    const { first, base } = typedWhileHeld();
    const next = page({ data: boardJson('Mine'), client: 'old-page' }, base, first.store);
    expect(next.store.getState().board.name).toBe('Typed while held');
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(next.fake.writes).toHaveLength(1);
    expect(next.fake.writes[0].data).toContain('Typed while held');
  });

  it('a board leaving Trash after 30 days in between doesn’t stop the note matching the same boards (job 376)', () => {
    const data = serializeWorkspace({
      home: 'home',
      boards: { home: { ...createBoard(), name: 'Mine' } },
      trash: { old: { board: { ...createBoard(), name: 'Old' }, deletedAt: Date.now() - 30 * 86_400_000 + 3_600_000, cards: [] } },
    });
    const first = page({ data, client: 'old-page', deleting: 'started' });
    first.store.renameBoard('Typed while held');
    const base = first.onHeld.mock.calls[0][0] as string;
    first.sync.stop();
    vi.setSystemTime(Date.now() + 2 * 3_600_000); // the board in Trash is now past 30 days
    const next = page({ data, client: 'old-page' }, base, first.store);
    expect(next.store.getState().board.name).toBe('Typed while held');
  });

  it('a note left by the app before text sizes became numbers (saved version 3) still matches the same boards', () => {
    const { first } = typedWhileHeld();
    const ws = readWorkspace(boardJson('Mine'))!.ws;
    const noted = contentHash(serializeWorkspace(ws).replace(`{"version":${WORKSPACE_VERSION},`, '{"version":3,'));
    const next = page({ data: boardJson('Mine'), client: 'old-page' }, noted, first.store);
    expect(next.store.getState().board.name).toBe('Typed while held');
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(next.fake.writes).toHaveLength(1);
  });

  it('if the boards online changed since (work done elsewhere later), they win as on any open, and the note is dropped', () => {
    const { first, base } = typedWhileHeld();
    const next = page({ data: boardJson('Newer, from another device'), client: 'old-page' }, base, first.store);
    expect(next.store.getState().board.name).toBe('Newer, from another device');
    expect(next.onHeld).toHaveBeenCalledWith(null);
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(next.fake.writes).toEqual([]);
  });

  it('opened from this device’s offline copy, it waits for the server’s: newer work there wins (code review)', () => {
    const { first, base } = typedWhileHeld();
    const next = page({ ...started(), cached: true }, base, first.store);
    expect(next.store.getState().board.name).toBe('Typed while held');
    // The deleting failed long ago, and another device worked on the boards since.
    next.fake.send({ data: boardJson('Newer, from another device'), client: 'laptop' });
    expect(next.store.getState().board.name).toBe('Newer, from another device');
    expect(next.onHeld).toHaveBeenCalledWith(null);
    vi.advanceTimersByTime(DELETING_WAIT_MS * 2);
    expect(next.fake.writes).toEqual([]);
  });

  it('opened from this device’s offline copy, the server’s still holding the same boards: this device’s copy goes', () => {
    const { first, base } = typedWhileHeld();
    const next = page({ data: boardJson('Mine'), client: 'old-page', cached: true }, base, first.store);
    next.fake.send({ data: boardJson('Mine'), client: 'old-page' });
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(next.fake.writes).toHaveLength(1);
    expect(next.fake.writes[0].data).toContain('Typed while held');
  });

  it('opened from this device’s offline copy of a marker, server confirms the same marker, then timeout uploads this device’s copy', async () => {
    const { first, base } = typedWhileHeld();
    const next = page({ ...started(), cached: true }, base, first.store);
    // Cached marker does not start the timeout.
    vi.advanceTimersByTime(DELETING_WAIT_MS * 2);
    expect(next.fake.writes).toEqual([]);
    // Server confirms the same marker: stays held and starts the timeout.
    next.fake.send(started());
    expect(next.onSaveState).toHaveBeenLastCalledWith('held');
    vi.advanceTimersByTime(DELETING_WAIT_MS - 1);
    expect(next.fake.writes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(next.fake.writes).toHaveLength(1);
    expect(next.fake.writes[0].data).toContain('Typed while held');
    await settled();
    expect(next.onHeld).toHaveBeenLastCalledWith(null);
    expect(next.onSaveState).toHaveBeenLastCalledWith('saved');
  });

  it('a change already taken back when the marker comes isn’t noted, and the note goes once the boards are back', () => {
    const { store, fake, onHeld, onSaveState } = page({ data: boardJson('Mine'), client: 'old-page' });
    store.renameBoard('Typed');
    store.renameBoard('Mine');
    fake.send(started());
    expect(onHeld).not.toHaveBeenCalled();
    fake.send({ data: boardJson('Mine'), client: 'old-page' });
    expect(onSaveState).not.toHaveBeenLastCalledWith('held');
  });

  it('a page still open sends its changes once the boards are back, and drops the note', async () => {
    const { store, fake, onHeld } = page(started());
    store.renameBoard('Typed while held');
    fake.send({ data: boardJson('Mine'), client: 'old-page' });
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    await settled();
    expect(onHeld).toHaveBeenLastCalledWith(null);
  });
});

// Job 92 (whole-app review, H1): signed in, the page was closed before its last saves reached the
// server, and it is opened again (offline, say). The online copy then exists only as those unsent
// saves ("pending"): the board opens from them; the server gets them once they arrive.
describe('opening from saves a closed page never sent (job 92)', () => {
  function opened() {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onReady = vi.fn();
    const onGone = vi.fn();
    const onSaveState = vi.fn();
    const sync = startSync(store, fake.remote, { client: 'me', onReady, onError: vi.fn(), onGone, onSaveState });
    const data = boardJson('Made offline');
    fake.send({ data, client: 'old-page', pending: true });
    return { store, fake, onReady, onGone, onSaveState, sync, data };
  }

  it('opens the board from them, sending nothing (they are on their way already)', () => {
    const { store, fake, onReady, sync } = opened();
    expect(onReady).toHaveBeenCalledOnce();
    expect(store.getState().board.name).toBe('Made offline');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(fake.writes).toEqual([]);
    sync.stop();
  });

  it('says “Saving…” until the server has them, then “Saved”; nothing is replaced and nothing is sent', () => {
    const { store, fake, onSaveState, sync, data } = opened();
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(onSaveState).toHaveBeenLastCalledWith('saving');
    const before = store.workspace();
    fake.send({ data, client: 'old-page' });
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    expect(onSaveState).toHaveBeenLastCalledWith('saved');
    expect(store.workspace()).toBe(before);
    expect(fake.writes).toEqual([]);
    sync.stop();
  });

  it('edits made after opening wait until those are on the server, then are sent on top of them', async () => {
    const { store, fake, sync } = opened();
    const first = serializeWorkspace(store.workspace());
    store.renameBoard('Edited offline');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY * 3);
    expect(fake.writes).toEqual([]);
    fake.send({ data: first, client: 'old-page' });
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].data).toContain('Edited offline');
    sync.stop();
  });

  it('if the server refuses them and has no board, that is not taken for a deleted account: this page uploads its boards, and says so if that is refused too', async () => {
    const { store, fake, onGone, onSaveState, sync } = opened();
    fake.control.fail = true;
    fake.send(null);
    expect(onGone).not.toHaveBeenCalled();
    expect(fake.writes).toHaveLength(1);
    expect(fake.writes[0].data).toContain('Made offline');
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    // Firestore puts "no board" back again after the refusal: not sent again in a loop.
    fake.send(null);
    expect(fake.writes).toHaveLength(1);
    expect(store.getState().board.name).toBe('Made offline');
    sync.stop();
  });

  it('if the server refuses them and has an older board, that board comes back, as before this fix', () => {
    const { store, fake, sync } = opened();
    fake.send({ data: boardJson('Older online'), client: 'laptop' });
    expect(store.getState().board.name).toBe('Older online');
    sync.stop();
  });

  // Job 94 (owner decision 2026-10-18): saves over the online limit (firestore.rules, 900,000
  // characters) will be refused, so the red banner shows as soon as the board opens from them.
  function openedWith(data: string) {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onSaveState = vi.fn();
    const sync = startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onSaveState });
    fake.send({ data, client: 'old-page', pending: true });
    return { store, fake, onSaveState, sync };
  }
  /** A board whose saved text is exactly `size` characters (as the rules count them), `emoji` of them emoji. */
  function boardOfSize(size: number, emoji = 0) {
    const base = boardJson('Too big ').length;
    return boardJson('Too big ' + '😀'.repeat(emoji) + 'x'.repeat(size - base - emoji));
  }

  it('over the online limit: says “Couldn’t save online” straight away, keeps them, sends nothing by itself', async () => {
    const { store, fake, onSaveState, sync } = openedWith(boardOfSize(900_001));
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    expect(fake.writes).toEqual([]);
    // Firestore then puts the older online copy back: not applied, and never "Saved".
    fake.send({ data: boardJson('Older online'), client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 2);
    await settled();
    expect(store.getState().board.name.startsWith('Too big')).toBe(true);
    expect(onSaveState).not.toHaveBeenCalledWith('saved');
    sync.stop();
  });

  it('over the limit: the next change tries again, even one undone back to the same boards', async () => {
    const { store, fake, onSaveState, sync } = openedWith(boardOfSize(900_001));
    await vi.advanceTimersByTimeAsync(SYNC_DELAY * 2);
    const name = store.getState().board.name;
    store.renameBoard('Smaller');
    store.renameBoard(name);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    fake.control.fail = true;
    store.renameBoard('Smaller');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    await settled();
    expect(fake.writes).toHaveLength(2);
    expect(onSaveState).toHaveBeenLastCalledWith('failed');
    fake.control.fail = false;
    store.renameBoard('Smaller still');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    await settled();
    expect(onSaveState).toHaveBeenLastCalledWith('saved');
    sync.stop();
  });

  it('exactly at the limit, counted in characters as the rules do (an emoji is one), is not taken for a refusal', () => {
    const withEmoji = boardOfSize(900_000, 10);
    expect(withEmoji.length).toBeGreaterThan(900_000);
    for (const data of [boardOfSize(900_000), withEmoji]) {
      const { onSaveState, sync } = openedWith(data);
      expect(onSaveState).toHaveBeenLastCalledWith('saving');
      sync.stop();
    }
  });

  it('the limit is the one in firestore.rules', () => {
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    expect(rules).toContain(`text.size() <= ${ONLINE_LIMIT}`);
  });

  it('a version the server has, however big, is not checked here (the rules decide)', () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onSaveState = vi.fn();
    const sync = startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onSaveState });
    fake.send({ data: boardOfSize(900_001), client: 'laptop' });
    expect(onSaveState).not.toHaveBeenCalledWith('failed');
    sync.stop();
  });

  it('a pending version after one the server has is never taken for a deleted account', () => {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onGone = vi.fn();
    const sync = startSync(store, fake.remote, { client: 'me', onReady: vi.fn(), onError: vi.fn(), onGone });
    fake.send({ data: boardJson('Online'), client: 'laptop' });
    fake.send({ data: boardJson('Online'), client: 'laptop', pending: true });
    expect(onGone).not.toHaveBeenCalled();
    sync.stop();
  });
});

describe('Journal formatting edited on two devices at once (job 119)', () => {
  // The person's own boards sync whole, the latest save winning: a Journal note's text and its
  // formatting always travel together, so the formatting is never separated from its words.
  it('the note that wins keeps the formatting it was saved with, on both devices', async () => {
    vi.setSystemTime(new Date(2026, 9, 19, 9));
    const device = (client: string) => {
      const store = createStore(null, (fn) => fn());
      const fake = fakeRemote();
      const sync = startSync(store, fake.remote, { client, onReady: () => {}, onError: () => {} });
      return { store, fake, sync };
    };
    const note = (s: ReturnType<typeof createStore>) => {
      const board = s.workspace().boards[s.getState().ui.journalBoard!];
      return Object.values(board.cards).find((c): c is NoteCard => c.kind === 'note')!;
    };
    const bold = (t: string): Rich => [{ type: 'p', runs: [{ text: t, b: true }] }];
    const a = device('laptop');
    a.fake.send(null);
    a.store.openJournal();
    a.store.setJournal(note(a.store).id, bold('hello'), false);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    const b = device('phone');
    b.fake.send(a.fake.writes.at(-1)!);
    b.store.openJournal();
    expect(note(b.store).rich).toEqual(bold('hello'));

    // At about the same time: the laptop types, the phone changes the formatting; both upload, and
    // the phone's save lands last, so it is the one both devices end up with.
    a.store.setJournal(note(a.store).id, bold('hello there'));
    b.store.setJournal(note(b.store).id, [{ type: 'h1', runs: [{ text: 'hello' }] }], false);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    a.fake.send(b.fake.writes.at(-1)!);
    for (const s of [a.store, b.store]) {
      const n = note(s);
      expect(n.rich).toEqual([{ type: 'h1', runs: [{ text: 'hello' }] }]);
      expect(journalRich(n.text, n.rich)).toBe(n.rich);
    }
    expect(note(a.store)).toEqual(note(b.store));
    a.sync.stop();
    b.sync.stop();
  });
});

describe('one computer, several accounts (job #145, review 137-A finding H2)', () => {
  /** A browser's storage; `full`: nothing bigger fits; `refuse`: keys that can't be saved; `blocked`: it can't be used at all. */
  function memoryStorage(init: Record<string, string> = {}) {
    const data = new Map<string, string>(Object.entries(init));
    const control = { full: false, blocked: false, refuse: (() => false) as (key: string) => boolean };
    const check = () => {
      if (control.blocked) throw new Error('SecurityError');
    };
    return {
      data,
      control,
      getItem: (k: string) => (check(), data.get(k) ?? null),
      setItem: (k: string, v: string) => {
        check();
        if (control.refuse(k) || (control.full && (data.get(k)?.length ?? 0) < v.length)) throw new Error('QuotaExceededError');
        data.set(k, v);
      },
      removeItem: (k: string) => (check(), void data.delete(k)),
    };
  }
  /** Alice used this browser and signed out: her boards, her private journal among them, are still on it. */
  function aliceLeftHerBoards(owner: string | null = 'alice') {
    let diary = { ...createBoard(), name: 'Alice private journal' };
    diary = addCard(diary, { ...(createCard('note', 'n') as NoteCard), text: 'secret' }, { type: 'loose', x: 0, y: 0 });
    const boards = serializeWorkspace({ home: 'home', boards: { home: { ...createBoard(), name: 'Alice home' }, j: diary } });
    return memoryStorage({ [BOARD_KEY]: boards, ...(owner ? { [OWNER_KEY]: owner } : {}) });
  }
  const names = (ws: { boards: Record<string, { name: string }> }) => Object.values(ws.boards).map((b) => b.name).sort();
  /** Signs `uid` in on `store` as src/sync/session.ts does; the online copy is `online` (null: none yet). */
  async function signIn(store: Store, storage: ReturnType<typeof memoryStorage>, uid: string, online: string | null, held: string | null) {
    claimDevice(store, storage, uid, held);
    const fake = fakeRemote();
    const guard = ownBoardsGuard(store, fake.remote, () => false, new Set());
    guard.known();
    const sync = startSync(store, guard.remote, { client: uid, onReady: () => {}, onError: () => {}, isShared: guard.isShared });
    fake.send(online === null ? null : { data: online, client: `${uid}-laptop` });
    await vi.advanceTimersByTimeAsync(2000);
    return { sync, uploaded: fake.writes.map((w) => names(readWorkspace(w.data)!.ws)) };
  }
  const preview = (store: Store) => store.previewVersion({ id: 'v1', savedAt: 0, label: '' } as unknown as VersionMeta, store.workspace().boards.j);

  it('a new account with nothing online yet never gets, sees or uploads the boards the last account left', async () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    // She was looking at an old version of her journal when she signed out.
    preview(store);
    const bob = await signIn(store, storage, 'bob', null, 'alice');
    expect(store.getState().ui.preview).toBeNull();
    expect(names(store.workspace())).not.toContain('Alice home');
    expect(names(store.workspace())).not.toContain('Alice private journal');
    expect(bob.uploaded.flat()).not.toContain('Alice home');
    expect(bob.uploaded.flat()).not.toContain('Alice private journal');
    // Undo can't bring them back either.
    expect(store.getState().ui.canUndo).toBe(false);
    // Alice's copy is kept aside on the device, untouched; the device's boards are Bob's now.
    expect(names(readWorkspace(storage.getItem(parkedKey('alice')))!.ws)).toEqual(['Alice home', 'Alice private journal']);
    expect(storage.getItem(OWNER_KEY)).toBe('bob');
    bob.sync.stop();
    store.flush();
    expect(storage.getItem(BOARD_KEY)).not.toContain('Alice');
    // Reloaded, the page opens on Bob's boards, not Alice's.
    expect(names(createStore(storage, (fn) => fn()).workspace())).not.toContain('Alice home');
  });

  it('a new account with boards online gets those, and nothing of the last account’s', async () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    const bob = await signIn(store, storage, 'bob', serializeWorkspace({ home: 'bh', boards: { bh: { ...createBoard(), name: 'Bob home' } } }), 'alice');
    expect(names(store.workspace())).toEqual(['Bob home']);
    expect(bob.uploaded).toEqual([]);
    bob.sync.stop();
  });

  it('another open tab, still holding the last account’s boards, doesn’t give them to the new account either', async () => {
    const storage = aliceLeftHerBoards();
    const tabA = createStore(storage, (fn) => fn());
    const tabB = createStore(storage, (fn) => fn());
    // Bob signs in; tab B gets there first and keeps Alice's boards aside.
    claimDevice(tabB, storage, 'bob', 'alice');
    tabB.renameBoard('Bob home');
    tabB.flush();
    const a = await signIn(tabA, storage, 'bob', null, 'alice');
    expect(names(tabA.workspace())).toEqual(['Bob home']);
    expect(a.uploaded.flat()).not.toContain('Alice home');
    expect(names(readWorkspace(storage.getItem(parkedKey('alice')))!.ws)).toEqual(['Alice home', 'Alice private journal']);
    a.sync.stop();
  });

  it('a change in a tab still holding the last account’s boards isn’t saved over the new account’s (review 181-A L1)', async () => {
    const storage = aliceLeftHerBoards();
    const tabA = createStore(storage, (fn) => fn());
    const tabB = createStore(storage, (fn) => fn());
    claimDevice(tabB, storage, 'bob', 'alice');
    tabB.renameBoard('Bob home');
    tabB.flush();
    // Something still changes Alice's boards in tab A (a late tidy, say), and is saved there.
    tabA.renameBoard('Alice home, edited');
    tabA.flush();
    expect(names(readWorkspace(storage.getItem(BOARD_KEY))!.ws)).toEqual(['Bob home']);
    const a = await signIn(tabA, storage, 'bob', null, 'alice');
    expect(a.uploaded.flat()).not.toContain('Alice private journal');
    a.sync.stop();
    // Tab B, the one holding Bob's boards, still saves.
    tabB.renameBoard('Bob home 2');
    tabB.flush();
    expect(names(readWorkspace(storage.getItem(BOARD_KEY))!.ws)).toEqual(['Bob home 2']);
  });

  it('the earlier account gets its boards back when it signs in here again', async () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    const bob = await signIn(store, storage, 'bob', null, 'alice');
    store.renameBoard('Bob home');
    await vi.advanceTimersByTimeAsync(2000);
    bob.sync.stop();
    // Alice is back offline (her online copy hasn't come yet): her boards from this device open.
    claimDevice(store, storage, 'alice', 'bob');
    expect(names(store.workspace())).toEqual(['Alice home', 'Alice private journal']);
    expect(storage.getItem(OWNER_KEY)).toBe('alice');
    expect(storage.getItem(parkedKey('alice'))).toBeNull();
    expect(names(readWorkspace(storage.getItem(parkedKey('bob')))!.ws)).toEqual(['Bob home']);
    // With no online copy, they go to her account (hers, so that is right).
    const fake = fakeRemote();
    const sync = startSync(store, fake.remote, { client: 'alice', onReady: () => {}, onError: () => {} });
    fake.send(null);
    expect(names(readWorkspace(fake.writes[0].data)!.ws)).toEqual(['Alice home', 'Alice private journal']);
    sync.stop();
  });

  it('each account’s last agreed versions of its shared boards go aside and come back with its boards', () => {
    const storage = aliceLeftHerBoards();
    storage.setItem(sharesKey('alice'), JSON.stringify([{ id: 's1', owner: false, ownerUid: 'carol' }]));
    storage.setItem(baseKey('s1'), 'alice-rev-5');
    const store = createStore(storage, (fn) => fn());
    claimDevice(store, storage, 'bob', 'alice');
    // Bob is on the same share; his page moves its agreed version on.
    storage.setItem(sharesKey('bob'), JSON.stringify([{ id: 's1', owner: false, ownerUid: 'carol' }]));
    storage.setItem(baseKey('s1'), 'bob-rev-10');
    claimDevice(store, storage, 'alice', 'bob');
    // Alice's boards come back with the version they were agreed at, so they combine as after a reload.
    expect(storage.getItem(baseKey('s1'))).toBe('alice-rev-5');
    claimDevice(store, storage, 'bob', 'alice');
    expect(storage.getItem(baseKey('s1'))).toBe('bob-rev-10');
  });

  it('a change on this page not saved on the device yet is kept aside too', () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    store.renameBoard('Alice home, renamed');
    claimDevice(store, storage, 'bob', 'alice');
    expect(names(readWorkspace(storage.getItem(parkedKey('alice')))!.ws)).toContain('Alice home, renamed');
  });

  it('the boards kept aside are the saved text itself, so nothing this page couldn’t read is lost', () => {
    const storage = aliceLeftHerBoards();
    const newer = JSON.stringify({ version: 99, boards: 'from a newer app' });
    storage.setItem(BOARD_KEY, newer);
    const store = createStore(storage, (fn) => fn());
    claimDevice(store, storage, 'bob', 'alice');
    expect(storage.getItem(parkedKey('alice'))).toBe(newer);
  });

  it('boards kept aside that can’t be read (saved by a newer version) are neither opened, emptied nor dropped', () => {
    const storage = aliceLeftHerBoards();
    const newer = JSON.stringify({ version: 99, boards: 'from a newer app' });
    storage.setItem(parkedKey('bob'), newer);
    const store = createStore(storage, (fn) => fn());
    const before = new Map(storage.data);
    expect(() => claimDevice(store, storage, 'bob', 'alice')).toThrow();
    expect(storage.data).toEqual(before);
    expect(names(store.workspace())).toEqual(['Alice home', 'Alice private journal']);
  });

  it('the same account signing in again changes nothing', () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    const before = new Map(storage.data);
    claimDevice(store, storage, 'alice', 'alice');
    expect(names(store.workspace())).toEqual(['Alice home', 'Alice private journal']);
    expect(storage.data).toEqual(before);
  });

  it('boards saved before this change (no owner kept yet) stay with the first account that signs in, which is then remembered', async () => {
    const storage = aliceLeftHerBoards(null);
    const store = createStore(storage, (fn) => fn());
    const first = await signIn(store, storage, 'alice', null, null);
    expect(first.uploaded[0]).toEqual(['Alice home', 'Alice private journal']);
    expect(storage.getItem(OWNER_KEY)).toBe('alice');
    first.sync.stop();
    // The next account is a different one: Alice's boards are kept aside, not given to it.
    const bob = await signIn(store, storage, 'bob', null, 'alice');
    expect(bob.uploaded.flat()).not.toContain('Alice home');
    bob.sync.stop();
  });

  it('if the earlier account’s boards can’t be kept aside (storage full), nothing changes and it refuses', () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    preview(store);
    const before = new Map(storage.data);
    storage.control.full = true;
    expect(() => claimDevice(store, storage, 'bob', 'alice')).toThrow();
    expect(storage.data).toEqual(before);
    expect(names(store.workspace())).toEqual(['Alice home', 'Alice private journal']);
    expect(store.getState().ui.preview).not.toBeNull();
  });

  it('if the new account’s boards can’t be saved after Alice’s were kept aside, hers don’t stay as the device’s boards', () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    storage.control.refuse = (k) => k === BOARD_KEY;
    claimDevice(store, storage, 'bob', 'alice');
    expect(storage.getItem(BOARD_KEY)).toBeNull();
    expect(names(readWorkspace(storage.getItem(parkedKey('alice')))!.ws)).toEqual(['Alice home', 'Alice private journal']);
    expect(names(createStore(storage, (fn) => fn()).workspace())).not.toContain('Alice home');
  });

  it('with no owner kept and storage full, the first account still signs in', () => {
    const storage = aliceLeftHerBoards(null);
    const store = createStore(storage, (fn) => fn());
    storage.control.full = true;
    expect(() => claimDevice(store, storage, 'alice', null)).not.toThrow();
    expect(names(store.workspace())).toEqual(['Alice home', 'Alice private journal']);
  });

  it('with the browser’s storage blocked, it can’t tell whose the boards are, so it refuses', () => {
    const storage = aliceLeftHerBoards();
    const store = createStore(storage, (fn) => fn());
    storage.control.blocked = true;
    expect(() => claimDevice(store, storage, 'bob', 'alice')).toThrow();
  });
});

// Job #148 (review 137-A, finding H1): opening the app from an older offline copy, the automatic tidy-up
// (a block drawn taller here: another text size or font) counted as a change made here, so it was
// uploaded over the newer online copy, and another device's edit was lost everywhere.
describe('automatic tidying never overwrites a newer online copy (job #148)', () => {
  /** The phone's offline copy (cards A and B), and the online copy the laptop has saved since (with card C). */
  function copies() {
    let v1 = { ...createBoard(), name: 'Home' };
    v1 = addCard(v1, { ...(createCard('note', 'a') as NoteCard), text: 'A' }, { type: 'loose', x: 0, y: 0 });
    v1 = addCard(v1, { ...(createCard('note', 'b') as NoteCard), text: 'B' }, { type: 'loose', x: 0, y: 200 });
    const v2 = addCard(v1, { ...(createCard('note', 'c') as NoteCard), text: 'From the laptop' }, { type: 'loose', x: 600, y: 0 });
    const doc = (board: typeof v1) => serializeWorkspace({ home: 'home', boards: { home: board } });
    return { old: doc(v1), newer: doc(v2) };
  }

  it('the newer copy arriving while a tidy-up waits to upload is shown, and nothing is uploaded', async () => {
    const { store, fake, onSaveState } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop' });
    store.setMeasuredHeight('a', 400); // drawn taller here: B is moved out of its way
    expect(store.getState().board.cards.b.y).not.toBe(200);
    vi.advanceTimersByTime(SYNC_DELAY / 2);
    fake.send({ data: newer, client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    await settled();
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
    expect(onSaveState.mock.calls.at(-1)?.[0]).toBe('saved');
  });

  it('opened from the offline copy, a tidy-up is not uploaded before the server’s copy has come, however long that takes', async () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop', cached: true });
    store.setMeasuredHeight('a', 400);
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    await settled();
    expect(fake.writes).toEqual([]);
    fake.send({ data: newer, client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
  });

  it('when the server’s copy is the same as the offline one, the tidy-up is uploaded once it has come', () => {
    const { store, fake } = setup();
    const { old } = copies();
    fake.send({ data: old, client: 'laptop', cached: true });
    store.setMeasuredHeight('a', 400);
    const tidied = store.getState().board.cards.b.y;
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    fake.send({ data: old, client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.cards.b.y).toBe(tidied);
  });

  it('an edit the person made before the server’s copy came still counts as newer, and is uploaded', () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop', cached: true });
    store.renameBoard('Typed on the phone');
    vi.advanceTimersByTime(SYNC_DELAY / 2);
    fake.send({ data: newer, client: 'laptop' });
    expect(store.getState().board.name).toBe('Typed on the phone');
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.name).toBe('Typed on the phone');
  });

  it('restoring a backup of every board counts as made here: a copy arriving just after doesn’t replace it', () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop' });
    store.setShares([], true);
    const backup = serializeWorkspace({ home: 'home', boards: { home: { ...createBoard(), name: 'From the backup' }, b_more: createBoard() } });
    expect(store.restoreBackup(backup)).toEqual([]);
    vi.advanceTimersByTime(SYNC_DELAY / 2);
    fake.send({ data: newer, client: 'laptop' });
    expect(store.getState().board.name).toBe('From the backup');
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.home.name).toBe('From the backup');
  });

  it('a newer copy that waited for a gesture is shown when only tidying happened meanwhile', () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop' });
    store.startNewDrag('note');
    fake.send({ data: newer, client: 'laptop' });
    store.setMeasuredHeight('a', 400); // tidying runs during this gesture
    store.cancelNewDrag();
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
  });

  it('an edit on a shared board doesn’t make tidying of the person’s own boards count as newer', () => {
    const shared = { ...createBoard(), name: 'Shared' };
    const storage = (() => {
      const data: Record<string, string> = { [BOARD_KEY]: serializeWorkspace({ home: 'home', boards: { home: createBoard(), b_shared: shared } }) };
      return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
    })();
    const store = createStore(storage, (fn) => fn());
    const fake = fakeRemote();
    startSync(store, fake.remote, { client: 'me', onReady: () => {}, onError: () => {}, isShared: (id) => id === 'b_shared' });
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop', cached: true });
    store.openBoard('b_shared');
    store.renameBoard('Shared, renamed here');
    store.openBoard('home');
    store.setMeasuredHeight('a', 400);
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(fake.writes).toEqual([]);
    fake.send({ data: newer, client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
  });

  it('a share that ends while opening from the offline copy (its board goes) isn’t taken for a change made here', () => {
    const storage = (() => {
      const data: Record<string, string> = { [BOARD_KEY]: serializeWorkspace({ home: 'home', boards: { home: createBoard(), b_shared: { ...createBoard(), name: 'Shared' } } }) };
      return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
    })();
    const store = createStore(storage, (fn) => fn());
    const fake = fakeRemote();
    const shared = new Set(['b_shared']);
    startSync(store, fake.remote, { client: 'me', onReady: () => {}, onError: () => {}, isShared: (id) => shared.has(id) });
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop', cached: true });
    store.setMeasuredHeight('a', 400);
    shared.delete('b_shared'); // as sharing.ts does: the share is gone, then its board
    store.replaceBoards({ b_shared: null });
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(fake.writes).toEqual([]);
    fake.send({ data: newer, client: 'laptop' });
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
  });

  it('a newer copy that waited for a gesture is shown when an edit made meanwhile was undone', () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop' });
    store.startNewDrag('note');
    fake.send({ data: newer, client: 'laptop' });
    store.renameBoard('Briefly');
    store.renameBoard('Home');
    store.cancelNewDrag();
    vi.advanceTimersByTime(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toEqual([]);
  });

  it('a tidy-up after an edit was uploaded doesn’t win over a newer copy either', async () => {
    const { store, fake } = setup();
    const { old, newer } = copies();
    fake.send({ data: old, client: 'laptop' });
    store.addCard('note');
    await vi.advanceTimersByTimeAsync(SYNC_DELAY);
    expect(fake.writes).toHaveLength(1);
    store.setMeasuredHeight('a', 400);
    await vi.advanceTimersByTimeAsync(SYNC_DELAY / 2);
    fake.send({ data: newer, client: 'laptop' });
    await vi.advanceTimersByTimeAsync(SYNC_DELAY * 4);
    expect(store.getState().board.cards.c).toBeDefined();
    expect(fake.writes).toHaveLength(1);
  });

  it('deleting a board that no card opens counts as an edit made here, so a copy arriving just after doesn’t bring it back', () => {
    const { store, fake } = setup();
    let home = { ...createBoard(), name: 'Home' };
    home = addCard(home, { ...(createCard('note', 'a') as NoteCard), text: 'A' }, { type: 'loose', x: 0, y: 0 });
    const alone = addCard({ ...createBoard(), name: 'Alone' }, { ...(createCard('note', 'n') as NoteCard), text: 'N' }, { type: 'loose', x: 0, y: 0 });
    fake.send({ data: serializeWorkspace({ home: 'home', boards: { home, b_alone: alone } }), client: 'laptop' });
    store.deleteBoard('b_alone');
    vi.advanceTimersByTime(SYNC_DELAY / 2);
    const renamed = { ...home, name: 'Renamed on the laptop' };
    fake.send({ data: serializeWorkspace({ home: 'home', boards: { home: renamed, b_alone: alone } }), client: 'laptop' });
    expect(store.workspace().boards.b_alone).toBeUndefined();
    expect(fake.writes).toHaveLength(1);
    expect(JSON.parse(fake.writes[0].data).boards.b_alone).toBeUndefined();
  });
});

describe('onFresh: the online boards themselves are in, not only this device’s copy of them', () => {
  function open() {
    const store = createStore(null, (fn) => fn());
    const fake = fakeRemote();
    const onReady = vi.fn();
    const onFresh = vi.fn();
    startSync(store, fake.remote, { client: 'me', onReady, onError: vi.fn(), onFresh });
    return { store, fake, onReady, onFresh };
  }

  it('waits for the server’s copy after opening from the offline one, and is told once, with the boards in', () => {
    const { store, fake, onReady, onFresh } = open();
    fake.send({ data: boardJson('Old'), client: 'other', cached: true });
    expect(onReady).toHaveBeenCalledOnce();
    expect(onFresh).not.toHaveBeenCalled();
    onFresh.mockImplementation(() => expect(store.getState().board.name).toBe('New'));
    fake.send({ data: boardJson('New'), client: 'other', saves: { other: 2 } });
    fake.send({ data: boardJson('Newer'), client: 'other', saves: { other: 3 } });
    expect(onFresh).toHaveBeenCalledOnce();
  });

  it('is told straight away when the server answers first, also with no boards online yet', () => {
    const first = open();
    first.fake.send({ data: boardJson('Mine'), client: 'other' });
    expect(first.onFresh).toHaveBeenCalledOnce();
    const none = open();
    none.fake.send(null);
    expect(none.onFresh).toHaveBeenCalledOnce();
  });

  it('is never told for online boards this page can’t read', () => {
    const { fake, onFresh } = open();
    fake.send({ data: 'not boards', client: 'other' });
    expect(onFresh).not.toHaveBeenCalled();
  });
});
