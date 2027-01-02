import { beforeEach, describe, expect, it, vi } from 'vitest';
import { archivedBoards } from '../model/archive';
import { BOARD_KEY, UNREADABLE_KEY } from '../model/persist';
import { ADDED_KEY, NOT_NOW_KEY, TRIAL } from '../model/trialKey';
import { trialStorage } from '../model/trialStorage';
import { trialBoards } from '../model/trial';
import { readWorkspace, serializeWorkspace } from '../model/workspace';
import { createStore, type Store } from '../store/store';
import { ONLINE_LIMIT } from '../store/syncLimits';
import { collab } from './collabSession';
import { offerTrial, type Account } from './trialOffer';

// After signing in, a board tried before is offered once and added beside the account's own boards.

function memory() {
  const d = new Map<string, string>();
  return {
    get length() {
      return d.size;
    },
    key: (i: number) => [...d.keys()][i] ?? null,
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => void d.set(k, v),
    removeItem: (k: string) => void d.delete(k),
    keys: () => [...d.keys()],
  };
}

let device: ReturnType<typeof memory>;
let store: Store;
/** How the account's saving is going: nothing is saved online until `online` says so. */
let online: { saved: boolean; listeners: Set<() => void> };
const saved = (yes: boolean) => {
  online.saved = yes;
  [...online.listeners].forEach((l) => l());
};
let signedIn: string;
const account = (uid = 'alice'): Account => ({
  uid,
  name: `${uid}@example.com`,
  same: () => signedIn === uid,
  saved: () => online.saved,
  subscribe: (l) => (online.listeners.add(l), () => void online.listeners.delete(l)),
});

/** Tries a board in this browser, signed out: a note with `text` on it. */
function tryBoard(text: string) {
  const trial = createStore(trialStorage(device), (fn) => fn());
  trial.addCard('note');
  trial.setNoteText(trial.getState().ui.selection[0], text);
  trial.flush();
}
const trialRaw = () => device.getItem(`${TRIAL}${BOARD_KEY}`);
const texts = (s: Store) => Object.values(s.workspace().boards).flatMap((b) => Object.values(b.cards).map((c) => (c.kind === 'note' ? c.text : '')));
const yes = () => vi.fn(async () => true);
const no = () => vi.fn(async () => false);
const offer = (askUser: () => Promise<boolean | null>, who = account()) => offerTrial(store, device, who, askUser);

beforeEach(() => {
  device = memory();
  store = createStore(null, (fn) => fn());
  online = { saved: true, listeners: new Set() };
  signedIn = 'alice';
  collab.setNotice(null);
  // An account with a board of its own.
  store.renameBoard('Alice’s home');
  store.addCard('note');
  store.setNoteText(store.getState().ui.selection[0], 'Already here');
});

describe('a board tried before signing in', () => {
  it('is not asked about when there is none, or nothing is on it', async () => {
    const ask = yes();
    await offer(ask);
    createStore(trialStorage(device), (fn) => fn()).renameBoard('');
    await offer(ask);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks, naming the account, then adds it as a new board and opens it; the boards already there are untouched', async () => {
    tryBoard('Milk');
    const before = store.workspace();
    const ask = vi.fn(async (_q: { title: string; body: string }) => true);
    await offer(ask as never);
    expect(ask).toHaveBeenCalledOnce();
    expect(ask.mock.calls[0][0].body).toContain('alice@example.com');
    const now = store.workspace();
    expect(now.home).toBe(before.home);
    for (const [id, b] of Object.entries(before.boards)) expect(now.boards[id]).toBe(b);
    expect(Object.keys(now.boards)).toHaveLength(2);
    expect(Object.values(store.getState().board.cards)).toMatchObject([{ text: 'Milk' }]);
  });

  it('"Not now" adds nothing, keeps the trial, and is not asked again until the trial changes', async () => {
    tryBoard('Milk');
    const raw = trialRaw();
    const before = store.workspace();
    await offer(no());
    expect(store.workspace()).toBe(before);
    expect(trialRaw()).toBe(raw);
    const again = yes();
    await offer(again);
    expect(again).not.toHaveBeenCalled();
    tryBoard('Bread');
    await offer(again);
    expect(again).toHaveBeenCalledOnce();
  });

  it('pressing "Sign in to keep it" asks again after a "Not now"', async () => {
    tryBoard('Milk');
    await offer(no());
    device.removeItem(NOT_NOW_KEY); // what the button does
    const again = no();
    await offer(again);
    expect(again).toHaveBeenCalledOnce();
  });

  it('the copy in this browser goes only once the account’s boards are saved online', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    expect(trialRaw()).not.toBeNull();
    saved(false);
    expect(trialRaw()).not.toBeNull();
    saved(true);
    expect(device.keys().filter((k) => k.startsWith(TRIAL))).toEqual([]);
    expect(online.listeners.size).toBe(0);
  });

  it('a copy kept of an unreadable trial save stays on the device', async () => {
    tryBoard('Milk');
    device.setItem(TRIAL + UNREADABLE_KEY, 'broken');
    await offer(yes());
    expect(device.getItem(TRIAL + UNREADABLE_KEY)).toBe('broken');
  });

  it('closed before it was saved online: next time it is not added twice, and goes once it is saved', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    online.listeners.clear(); // the page closed
    const again = yes();
    await offer(again); // the boards came back with the added one among them
    expect(again).not.toHaveBeenCalled();
    expect(texts(store).filter((t) => t === 'Milk')).toHaveLength(1);
    saved(true);
    expect(trialRaw()).toBeNull();
  });

  it('closed before it was saved, and it didn’t get in: it is asked about again, nothing lost', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    online.listeners.clear();
    store = createStore(null, (fn) => fn()); // the account as it was online
    await offer(yes());
    expect(texts(store)).toContain('Milk');
  });

  it('on its way into one account, another that signs in is asked too, by its own name; after its "Not now" the first one finishes, without adding it twice', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    const alices = store;
    signedIn = 'bob';
    store = createStore(null, (fn) => fn());
    const ask = vi.fn(async (_q: { title: string; body: string }) => false);
    await offer(ask as never, account('bob'));
    saved(true); // bob's boards, not alice's
    expect(ask.mock.calls[0][0].body).toContain('bob@example.com');
    expect(texts(store)).not.toContain('Milk');
    expect(trialRaw()).not.toBeNull();

    signedIn = 'alice';
    store = alices;
    const again = yes();
    await offer(again);
    expect(again).not.toHaveBeenCalled();
    expect(texts(store).filter((t) => t === 'Milk')).toHaveLength(1);
    expect(trialRaw()).toBeNull();
  });

  it('on its way into an account that was deleted: the next one can still have it', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    signedIn = 'bob';
    store = createStore(null, (fn) => fn());
    await offer(yes(), account('bob'));
    expect(texts(store)).toContain('Milk');
    saved(true);
    expect(trialRaw()).toBeNull();
  });

  it('changed again while it was being saved: what is there now is kept', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    tryBoard('Bread');
    saved(true);
    expect(trialRaw()).toContain('Bread');
  });

  /** A trial with a second board ("Packing") inside it; returns its store, to change it later. */
  function tryTwo() {
    const trial = createStore(trialStorage(device), (fn) => fn());
    write(trial, 'Milk');
    const inner = trial.addBoardCard();
    trial.openBoard(inner);
    trial.renameBoard('Packing');
    write(trial, 'Socks');
    trial.openBoard('home');
    trial.flush();
    return { trial, inner };
  }
  const write = (s: Store, text: string) => {
    s.addCard('note');
    s.setNoteText(s.getState().ui.selection[0], text);
  };
  const others = () => Object.entries(store.workspace().boards).filter(([id]) => id !== 'home');
  const named = (name: string) => others().filter(([, b]) => b.name === name);

  it('changed before the add was saved online: the changed board comes as a new one beside the first; nothing in the account changes', async () => {
    const { trial } = tryTwo();
    online.saved = false;
    await offer(yes());
    const before = store.workspace().boards;
    // The same note changed in the trial and in the account, and a card of the trial removed.
    const [milk] = trial.getState().board.order;
    trial.setNoteText(milk, 'Oat milk');
    trial.flush();
    const ask = vi.fn(async (_q: { title: string; body: string }) => true);
    await offer(ask as never);
    expect(ask.mock.calls[0][0].body).toContain('has changed since');
    for (const [id, b] of Object.entries(before)) if (id !== 'home') expect(store.workspace().boards[id]).toBe(b);
    expect(named('Trial board')).toHaveLength(2);
    expect(named('Packing')).toHaveLength(1); // unchanged, so not added again
    expect(texts(store)).toEqual(expect.arrayContaining(['Milk', 'Oat milk', 'Socks']));
    saved(true);
    expect(trialRaw()).toBeNull();
  });

  it('a board deleted in the account stays deleted when another of the trial’s changes', async () => {
    const { trial } = tryTwo();
    online.saved = false;
    await offer(yes());
    const [[gone]] = named('Packing');
    store.deleteBoard(gone);
    write(trial, 'Eggs');
    trial.flush();
    await offer(yes());
    expect(named('Packing')).toHaveLength(0);
    expect(texts(store)).toContain('Eggs');
  });

  it('too big with the changed board as a second copy: nothing more is added, so the account keeps saving', async () => {
    const { trial } = tryTwo();
    online.saved = false;
    await offer(yes());
    write(trial, 'b'.repeat(500_000));
    trial.flush();
    write(store, 'a'.repeat(ONLINE_LIMIT - 450_000));
    const before = store.workspace();
    const ask = yes();
    await offer(ask);
    expect(ask).not.toHaveBeenCalled();
    expect(store.workspace()).toBe(before);
  });

  it('another account adding it doesn’t make the first forget what it already has', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    const alices = store;
    signedIn = 'bob';
    store = createStore(null, (fn) => fn());
    await offer(yes(), account('bob'));
    signedIn = 'alice';
    store = alices;
    const again = yes();
    await offer(again);
    expect(again).not.toHaveBeenCalled();
    expect(texts(store).filter((t) => t === 'Milk')).toHaveLength(1);
  });

  it('a board deleted in the account isn’t added back when a changed board still opens it', async () => {
    const { trial } = tryTwo();
    online.saved = false;
    await offer(yes());
    const [[gone]] = named('Packing');
    store.deleteBoard(gone);
    write(trial, 'Eggs');
    trial.flush();
    await offer(yes());
    expect(named('Packing')).toHaveLength(0);
    expect(store.workspace().trash?.[gone]).toBeDefined();
    // The newer board has no card that opens nothing.
    for (const [, b] of others()) for (const c of Object.values(b.cards)) if (c.kind === 'board') expect(store.workspace().boards[c.boardId]).toBeDefined();
    expect(texts(store)).toContain('Eggs');
  });

  it('a second add that was lost isn’t taken for saved: the trial stays, and it is asked about again', async () => {
    const { trial } = tryTwo();
    online.saved = false;
    await offer(yes());
    const first = store.workspace();
    write(trial, 'Eggs');
    trial.flush();
    await offer(yes());
    // The page closed before that one got anywhere: the account comes back as after the first.
    online.listeners.clear();
    store = createStore(null, (fn) => fn());
    store.replaceWorkspace(first);
    saved(true);
    const again = yes();
    online.saved = false;
    await offer(again);
    expect(again).toHaveBeenCalledOnce();
    expect(trialRaw()).not.toBeNull();
    expect(texts(store)).toContain('Eggs');
    expect(named('Packing')).toHaveLength(1);
    saved(true);
    expect(trialRaw()).toBeNull();
  });

  it('the size check counts the list of archived boards the add makes', async () => {
    const trial = createStore(trialStorage(device), (fn) => fn());
    const old = trial.newBoard();
    trial.renameBoard('Old trip');
    trial.openBoard('home');
    write(trial, 'b'.repeat(400_000));
    expect(trial.archiveBoard(old)).toBe(true);
    trial.flush();
    const add = trialBoards(readWorkspace(trialRaw())!.ws, store.workspace(), [], null)!;
    const size = (pad: number) => {
      const ws = store.workspace();
      return serializeWorkspace({ ...ws, boards: { ...ws.boards, ...add.boards } }).length + pad;
    };
    // Filled to just under the limit without the list: with it, over.
    write(store, '');
    const pad = store.getState().ui.selection[0];
    store.setNoteText(pad, 'a'.repeat(ONLINE_LIMIT - size(20)));
    const ask = yes();
    await offer(ask);
    expect(ask).not.toHaveBeenCalled();
    expect(collab.notice()).toMatch(/900,000-character/);
  });

  it('a second signed-in tab that hasn’t had the added boards yet adds them under the same ids', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    const first = Object.keys(store.workspace().boards).filter((id) => id !== 'home');
    store = createStore(null, (fn) => fn());
    await offer(yes());
    expect(Object.keys(store.workspace().boards).filter((id) => id !== 'home')).toEqual(first);
  });

  it('a board archived in the trial arrives archived, and the list of archived boards isn’t a board of its own', async () => {
    const trial = createStore(trialStorage(device), (fn) => fn());
    const old = trial.newBoard();
    trial.renameBoard('Old trip');
    trial.openBoard('home');
    trial.addCard('note');
    trial.setNoteText(trial.getState().ui.selection[0], 'Milk');
    expect(trial.archiveBoard(old)).toBe(true);
    trial.flush();
    await offer(yes());
    const ws = store.workspace();
    const named = Object.entries(ws.boards).filter(([, b]) => b.name === 'Old trip');
    expect(named).toHaveLength(1);
    expect(archivedBoards(ws)).toEqual([named[0][0]]);
    expect(Object.values(ws.boards).filter((b) => b.name === 'Archived boards')).toHaveLength(1);
    expect(store.getState().boards.open).not.toBe(named[0][0]);
  });

  it('signed out, or someone else signed in, with the question open: nothing is added and nothing is remembered', async () => {
    tryBoard('Milk');
    for (const answer of [true, false]) {
      signedIn = 'alice';
      const before = store.workspace();
      await offer(async () => {
        signedIn = 'bob';
        return answer;
      });
      expect(store.workspace()).toBe(before);
      expect(device.getItem(NOT_NOW_KEY)).toBeNull();
      expect(trialRaw()).not.toBeNull();
    }
  });

  it('what was typed in another tab while the question was open comes too', async () => {
    tryBoard('Milk');
    await offer(async () => {
      tryBoard('Bread');
      return true;
    });
    expect(texts(store)).toEqual(expect.arrayContaining(['Milk', 'Bread']));
  });

  it('two tabs asking at once add it once', async () => {
    tryBoard('Milk');
    online.saved = false;
    const first = store;
    await offer(async () => {
      // Meanwhile the other tab, on the same account, asked too and was answered first.
      store = createStore(null, (fn) => fn());
      await offer(yes());
      store = first;
      return true;
    });
    expect(texts(first)).not.toContain('Milk');
    expect(Object.keys(JSON.parse(device.getItem(ADDED_KEY)!).alice.boards)).toHaveLength(1);
  });

  it('too big for the account: nothing is added, it stays in this browser, and a note says so', async () => {
    tryBoard('b'.repeat(500_000));
    store.addCard('note');
    store.setNoteText(store.getState().ui.selection[0], 'a'.repeat(ONLINE_LIMIT - 450_000));
    const before = store.workspace();
    const ask = yes();
    await offer(ask);
    expect(ask).not.toHaveBeenCalled();
    expect(store.workspace()).toBe(before);
    expect(trialRaw()).not.toBeNull();
    expect(collab.notice()).toMatch(/900,000-character/);
  });

  it('refused for its size: the note isn’t repeated, and it is asked about once there is room', async () => {
    tryBoard('b'.repeat(500_000));
    store.addCard('note');
    const big = store.getState().ui.selection[0];
    store.setNoteText(big, 'a'.repeat(ONLINE_LIMIT - 450_000));
    const ask = yes();
    await offer(ask);
    expect(device.getItem(NOT_NOW_KEY)).toBeNull();
    collab.setNotice(null);
    await offer(ask);
    expect(collab.notice()).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    store.setNoteText(big, 'short');
    await offer(ask);
    expect(ask).toHaveBeenCalledOnce();
    expect(collab.notice()).toMatch(/Added/);
  });

  it('boards shared with the account don’t count towards its limit', async () => {
    tryBoard('b'.repeat(500_000));
    const theirs = store.newBoard();
    store.addCard('note');
    store.setNoteText(store.getState().ui.selection[0], 'a'.repeat(ONLINE_LIMIT - 450_000));
    store.setShares([{ id: 's', root: theirs, boards: [theirs], owner: false, ownerUid: 'sam', people: [] } as never], true);
    const ask = yes();
    await offer(ask);
    expect(ask).toHaveBeenCalledOnce();
    expect(collab.notice()).toMatch(/Added/);
  });

  it('waits until it is known which boards are shared, so a shared Journal isn’t taken for the account’s own', async () => {
    tryBoard('Milk');
    store.setShares([], false);
    const ask = yes();
    const asking = offer(ask);
    await Promise.resolve();
    expect(ask).not.toHaveBeenCalled();
    store.setShares([], true);
    await asking;
    expect(ask).toHaveBeenCalledOnce();
    expect(texts(store)).toContain('Milk');
  });

  it('signed out while waiting for that: never asked', async () => {
    tryBoard('Milk');
    store.setShares([], false);
    const ask = yes();
    const asking = offer(ask);
    signedIn = 'bob';
    store.setShares([], true);
    await asking;
    expect(ask).not.toHaveBeenCalled();
  });

  it('a question the app itself closed is no "Not now": it is asked again next time', async () => {
    tryBoard('Milk');
    await offer(async () => null);
    expect(device.getItem(NOT_NOW_KEY)).toBeNull();
    const again = no();
    await offer(again);
    expect(again).toHaveBeenCalledOnce();
  });

  it('a trial that can’t be read (damaged, or saved by a newer version) is left as it is', async () => {
    device.setItem(`${TRIAL}${BOARD_KEY}`, '{"version":99,"home":"home","boards":{}}');
    const ask = yes();
    await offer(ask);
    expect(ask).not.toHaveBeenCalled();
    expect(trialRaw()).toContain('99');
  });

  it('is saved as the app saves boards, so the copy added is the one tried', async () => {
    tryBoard('Milk');
    const tried = readWorkspace(trialRaw())!.ws;
    await offer(yes());
    expect(store.getState().board.cards).toEqual(tried.boards[tried.home].cards);
  });
});
