import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoard } from '../model/board';
import { collab } from '../sync/collabSession';
import { NOTE_WAIT_MS, ownSpaceUsed, spaceUsed, watchSpace, type SpaceNote } from './onlineSpace';
import type { Sharing } from './sharing';
import { createStore } from './store';
import { ONLINE_LIMIT, overLimit } from './syncLimits';

// Warn before the boards are full (owner OK, 2027-01-02, idea #14 of the competitor report): a person's
// own boards and Trash share one online limit, and the app only said so once a save was refused.

const SHARED = new Set<string>();

function memory() {
  const data = new Map<string, string>();
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}

/** A signed-in person's store, their shares known. */
function signedIn(uid = 'ann') {
  const store = createStore(null, (fn) => fn());
  collab.set({ isShared: (id: string) => SHARED.has(id) } as unknown as Sharing, { uid, name: uid, photo: null });
  store.setShares([], true);
  return store;
}

/** Fills the open board so that the person's own boards take `part` of their online space. */
function fill(store: ReturnType<typeof createStore>, part: number) {
  store.renameBoard('');
  const rest = Math.round(ownSpaceUsed(store)! * ONLINE_LIMIT);
  store.renameBoard('x'.repeat(Math.round(part * ONLINE_LIMIT) - rest));
  vi.advanceTimersByTime(NOTE_WAIT_MS);
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  SHARED.clear();
  collab.set(null, null);
});

describe('how much of the online space is used', () => {
  it('is full exactly where the online rules start refusing: counted in characters, an emoji as one', () => {
    for (const data of ['x'.repeat(ONLINE_LIMIT), `${'x'.repeat(ONLINE_LIMIT - 10)}${'🐜'.repeat(10)}`]) {
      expect(spaceUsed(data)).toBe(1);
      expect(overLimit(data)).toBe(false);
      expect(spaceUsed(`${data}x`)).toBeGreaterThan(1);
      expect(overLimit(`${data}x`)).toBe(true);
    }
    expect(spaceUsed('x'.repeat(ONLINE_LIMIT / 4))).toBe(0.25);
  });

  it('text in letters that take more room online fills it sooner (Firestore holds 1 MiB a document, in bytes)', () => {
    const chinese = '板'.repeat(347_000); // 3 bytes each
    expect(chinese.length / ONLINE_LIMIT).toBeLessThan(0.4);
    expect(spaceUsed(chinese)).toBeGreaterThan(0.99);
    expect(spaceUsed(chinese)).toBeLessThan(1);
    // Full a little before that, as the same document holds which page saved and when.
    expect(spaceUsed('板'.repeat(349_000))).toBeGreaterThan(1);
  });

  it('counts every board of the person’s own and Trash, not the boards shared with others', () => {
    const store = signedIn();
    const home = store.getState().boards.home;
    const empty = ownSpaceUsed(store)!;
    const big = { ...createBoard(), name: 'x'.repeat(ONLINE_LIMIT / 2) };
    const ws = store.workspace();
    store.replaceWorkspace({ ...ws, boards: { ...ws.boards, trip: big } });
    expect(ownSpaceUsed(store)! - empty).toBeCloseTo(0.5, 2);
    SHARED.add('trip');
    expect(ownSpaceUsed(store)).toBe(empty);
    store.replaceWorkspace({ home, boards: ws.boards, trash: { trip: { board: big, deletedAt: Date.now(), cards: [] } } });
    expect(ownSpaceUsed(store)! - empty).toBeCloseTo(0.5, 2);
  });

  it('is unknown where nothing is saved online, and until it is known which boards are shared', () => {
    const store = signedIn();
    expect(ownSpaceUsed(store)).not.toBeNull();
    store.setShares([], false);
    expect(ownSpaceUsed(store)).toBeNull();
    store.setShares([], true);
    collab.set(null, null);
    expect(ownSpaceUsed(store)).toBeNull();
  });
});

describe('the note before it is full', () => {
  /** The app open on `store`: the note showing now, and a way to close it. */
  function open(store: ReturnType<typeof createStore>, storage: Parameters<typeof watchSpace>[2] = memory()) {
    let note: SpaceNote | null = null;
    const stop = watchSpace(store, (n) => (note = n), storage);
    vi.advanceTimersByTime(NOTE_WAIT_MS);
    return { text: () => note?.text ?? null, close: () => note!.close(), stop };
  }

  it('comes at 80% and, closed, once more at 95%, each with how full it is and what to do', () => {
    const store = signedIn();
    const page = open(store);
    fill(store, 0.79);
    expect(page.text()).toBeNull();
    fill(store, 0.815);
    expect(page.text()).toMatch(/^Your online space is 81% full\. .*stay on this device only\. File in the ⋯ menu/);
    fill(store, 0.825);
    expect(page.text()).toContain('82% full');
    page.close();
    expect(page.text()).toBeNull();
    fill(store, 0.9);
    expect(page.text()).toBeNull();
    fill(store, 0.955);
    expect(page.text()).toContain('95% full');
    page.close();
    fill(store, 0.99);
    expect(page.text()).toBeNull();
    page.stop();
  });

  it('is there as the app opens, until it is closed; closed, it stays away at the next openings', () => {
    const storage = memory();
    const store = signedIn();
    fill(store, 0.85);
    open(store, storage).stop();
    const second = open(store, storage);
    expect(second.text()).toContain('85% full');
    second.close();
    second.stop();
    expect(open(store, storage).text()).toBeNull();
  });

  it('closed by one person, still comes for the next one to sign in on the device', () => {
    const storage = memory();
    const ann = signedIn('ann');
    fill(ann, 0.96);
    const first = open(ann, storage);
    first.close();
    first.stop();
    const bob = signedIn('bob');
    fill(bob, 0.92);
    const second = open(bob, storage);
    expect(second.text()).toContain('92% full');
    second.stop();
    // Not for Ann, back without Bob having closed his.
    signedIn('ann');
    expect(open(ann, storage).text()).toBeNull();
  });

  it('goes while it isn’t known how full the space is (shared boards loading again, or signed out)', () => {
    const store = signedIn();
    const page = open(store);
    fill(store, 0.85);
    expect(page.text()).toContain('85% full');
    store.setShares([], false);
    vi.advanceTimersByTime(NOTE_WAIT_MS);
    expect(page.text()).toBeNull();
    store.setShares([], true);
    vi.advanceTimersByTime(NOTE_WAIT_MS);
    expect(page.text()).toContain('85% full');
    page.stop();
  });

  it('goes once there is room again, and comes back if the space fills up again later', () => {
    const store = signedIn();
    const page = open(store);
    fill(store, 0.82);
    expect(page.text()).toContain('82% full');
    fill(store, 0.79);
    expect(page.text()).toBeNull();
    fill(store, 0.82);
    page.close();
    // Closed, typing around 80% doesn't bring it back; well under it and up again does.
    fill(store, 0.79);
    fill(store, 0.81);
    expect(page.text()).toBeNull();
    fill(store, 0.7);
    fill(store, 0.81);
    expect(page.text()).toContain('81% full');
    page.stop();
  });

  it('closed at 95%, making some room says nothing new, and filling up again does', () => {
    const store = signedIn();
    const page = open(store);
    fill(store, 0.96);
    page.close();
    fill(store, 0.82);
    expect(page.text()).toBeNull();
    fill(store, 0.96);
    expect(page.text()).toContain('96% full');
    page.stop();
  });

  it('waits for a pause in the typing', () => {
    const store = signedIn();
    fill(store, 0.85);
    let note: SpaceNote | null = null;
    const stop = watchSpace(store, (n) => (note = n), memory());
    vi.advanceTimersByTime(NOTE_WAIT_MS - 1);
    store.renameBoard(`${store.getState().board.name}y`);
    vi.advanceTimersByTime(NOTE_WAIT_MS - 1);
    expect(note).toBeNull();
    vi.advanceTimersByTime(1);
    expect(note).not.toBeNull();
    stop();
  });

  it('is left to the red “Couldn’t save online” banner once it is over the limit', () => {
    const store = signedIn();
    const page = open(store);
    fill(store, 0.96);
    expect(page.text()).toContain('96% full');
    fill(store, 1.01);
    expect(page.text()).toBeNull();
    fill(store, 0.97);
    expect(page.text()).toContain('97% full');
    page.stop();
  });

  it('with the device’s storage blocked it can still be closed', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const store = signedIn();
    const page = open(store, { getItem: blocked, setItem: blocked });
    fill(store, 0.85);
    expect(page.text()).toContain('85% full');
    page.close();
    fill(store, 0.86);
    expect(page.text()).toBeNull();
    page.stop();
  });
});
