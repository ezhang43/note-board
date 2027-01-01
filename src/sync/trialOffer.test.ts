import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOARD_KEY } from '../model/persist';
import { ADDED_KEY, NOT_NOW_KEY, TRIAL, trialStorage } from '../model/trialKey';
import { readWorkspace } from '../model/workspace';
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
const offer = (askUser: () => Promise<boolean>, who = account()) => offerTrial(store, device, who, askUser);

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

  it('on its way into one account, it is not offered to another', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    signedIn = 'bob';
    store = createStore(null, (fn) => fn());
    const ask = yes();
    await offer(ask, account('bob'));
    saved(true); // bob's boards, not alice's
    expect(ask).not.toHaveBeenCalled();
    expect(texts(store)).not.toContain('Milk');
    expect(trialRaw()).not.toBeNull();
  });

  it('changed again while it was being saved: what is there now is kept', async () => {
    tryBoard('Milk');
    online.saved = false;
    await offer(yes());
    tryBoard('Bread');
    saved(true);
    expect(trialRaw()).toContain('Bread');
    expect(device.getItem(ADDED_KEY)).toBeNull();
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
    expect(JSON.parse(device.getItem(ADDED_KEY)!).boards).toHaveLength(1);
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
