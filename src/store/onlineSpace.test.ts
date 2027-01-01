import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBoard } from '../model/board';
import { collab } from '../sync/collabSession';
import { HINT_WAIT_MS, ownSpaceUsed, spaceUsed, watchSpace } from './onlineSpace';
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
function signedIn() {
  const store = createStore(null, (fn) => fn());
  collab.set({ isShared: (id: string) => SHARED.has(id) } as unknown as Sharing, null);
  store.setShares([], true);
  return store;
}

/** Fills the open board so that the person's own boards take `part` of their online space. */
function fill(store: ReturnType<typeof createStore>, part: number) {
  store.renameBoard('');
  const rest = Math.round(ownSpaceUsed(store)! * ONLINE_LIMIT);
  store.renameBoard('x'.repeat(Math.round(part * ONLINE_LIMIT) - rest));
  vi.advanceTimersByTime(HINT_WAIT_MS);
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  SHARED.clear();
  collab.set(null, null);
  collab.setNotice(null);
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
    const chinese = '板'.repeat(349_000); // 3 bytes each
    expect(chinese.length / ONLINE_LIMIT).toBeLessThan(0.4);
    expect(spaceUsed(chinese)).toBeGreaterThan(0.99);
    expect(spaceUsed(chinese)).toBeLessThan(1);
    expect(spaceUsed('板'.repeat(350_000))).toBeGreaterThan(1);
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

describe('the hint before it is full', () => {
  it('comes once at 80% and once more at 95%, each with how full it is and what to do', () => {
    const store = signedIn();
    const stop = watchSpace(store, memory());
    fill(store, 0.79);
    expect(collab.notice()).toBeNull();
    fill(store, 0.815);
    expect(collab.notice()).toMatch(/^Your online space is 81% full\. .*stay on this device only\. File in the ⋯ menu/);
    collab.setNotice(null);
    fill(store, 0.9);
    expect(collab.notice()).toBeNull();
    fill(store, 0.955);
    expect(collab.notice()).toContain('95% full');
    collab.setNotice(null);
    fill(store, 0.99);
    expect(collab.notice()).toBeNull();
    stop();
  });

  it('is there as the app opens with nearly full boards, but not again at every opening', () => {
    const storage = memory();
    const store = signedIn();
    fill(store, 0.85);
    watchSpace(store, storage)();
    const stop = watchSpace(store, storage);
    vi.advanceTimersByTime(HINT_WAIT_MS);
    expect(collab.notice()).toContain('85% full');
    stop();
    // Signed out: it isn't news for whoever is next.
    expect(collab.notice()).toBeNull();
    const again = watchSpace(store, storage);
    vi.advanceTimersByTime(HINT_WAIT_MS);
    expect(collab.notice()).toBeNull();
    again();
  });

  it('goes once there is room again, and comes back if the space fills up again later', () => {
    const store = signedIn();
    const stop = watchSpace(store, memory());
    fill(store, 0.82);
    expect(collab.notice()).toContain('82% full');
    // Just under the line it goes, and a little more typing doesn't bring it straight back.
    fill(store, 0.79);
    expect(collab.notice()).toBeNull();
    fill(store, 0.81);
    expect(collab.notice()).toBeNull();
    fill(store, 0.5);
    fill(store, 0.81);
    expect(collab.notice()).toContain('81% full');
    stop();
  });

  it('making room, but not enough to get under 80%, takes the old note away and says nothing new', () => {
    const store = signedIn();
    const stop = watchSpace(store, memory());
    fill(store, 0.96);
    expect(collab.notice()).toContain('96% full');
    fill(store, 0.82);
    expect(collab.notice()).toBeNull();
    fill(store, 0.96);
    expect(collab.notice()).toContain('96% full');
    stop();
  });

  it('waits for a pause in the typing, and never replaces another note: it comes after the next change', () => {
    const store = signedIn();
    const stop = watchSpace(store, memory());
    collab.setNotice('Copied “Trip” to your boards.');
    fill(store, 0.85);
    expect(collab.notice()).toBe('Copied “Trip” to your boards.');
    collab.setNotice(null);
    store.renameBoard(`${store.getState().board.name}y`);
    vi.advanceTimersByTime(HINT_WAIT_MS - 1);
    store.renameBoard(`${store.getState().board.name}y`);
    vi.advanceTimersByTime(HINT_WAIT_MS - 1);
    expect(collab.notice()).toBeNull();
    vi.advanceTimersByTime(1);
    expect(collab.notice()).toContain('85% full');
    stop();
  });

  it('is left to the red “Couldn’t save online” banner once it is over the limit', () => {
    const store = signedIn();
    const stop = watchSpace(store, memory());
    fill(store, 1.01);
    expect(collab.notice()).toBeNull();
    // Back under it, but only just: that is worth saying.
    fill(store, 0.97);
    expect(collab.notice()).toContain('97% full');
    stop();
  });

  it('with the device’s storage blocked it still comes only once', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const store = signedIn();
    const stop = watchSpace(store, { getItem: blocked, setItem: blocked });
    fill(store, 0.85);
    expect(collab.notice()).toContain('85% full');
    collab.setNotice(null);
    fill(store, 0.86);
    expect(collab.notice()).toBeNull();
    stop();
  });
});
