import { describe, expect, it, vi } from 'vitest';
import { BOARD_KEY } from '../model/persist';
import { TRIAL } from '../model/trialKey';
import { trialStorage, type TrialTab } from '../model/trialStorage';
import { createStore, type Store } from './store';
import { followOtherTabs, savedHere } from './trialTabs';

// A board tried before signing in, open in several tabs of one browser, and whether it is really kept there.

const KEY = TRIAL + BOARD_KEY;

/** One browser: what a tab writes, every other tab hears about, as a browser tells them. */
function browser() {
  const d = new Map<string, string>();
  const tabs: { newer: ReturnType<typeof vi.fn>; deaf?: boolean; store: Store; hear: (e: { key: string | null; oldValue: string | null; newValue: string | null }) => void; leave: ReturnType<typeof vi.fn> }[] = [];
  const full = { on: false };
  const put = (from: number, key: string, value: string | null) => {
    const old = d.get(key) ?? null;
    if (value === old) return;
    if (value === null) d.delete(key);
    else d.set(key, value);
    tabs.forEach((t, i) => i !== from && !t.deaf && t.hear({ key, oldValue: old, newValue: value }));
  };
  const storageOf = (i: number) => ({
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full.on) throw new Error('full');
      put(i, k, v);
    },
    removeItem: (k: string) => put(i, k, null),
  });
  return {
    d,
    full,
    tabs,
    clear: () => put(-1, KEY, null),
    device: storageOf(-1),
    open() {
      const tab: TrialTab = {};
      const store = createStore(trialStorage(storageOf(tabs.length), tab), (fn) => fn());
      const leave = vi.fn();
      const newer = vi.fn();
      tabs.push({ store, hear: followOtherTabs(store, leave, tab, newer), leave, newer });
      return tabs.at(-1)!;
    },
  };
}
const write = (s: Store, text: string) => {
  s.addCard('note');
  s.setNoteText(s.getState().ui.selection[0], text);
};
const texts = (s: Store) => Object.values(s.getState().board.cards).flatMap((c) => (c.kind === 'note' ? [c.text] : [])).sort();

describe('a trial open in two tabs', () => {
  it('what one saves shows in the other', () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    expect(texts(two.store)).toEqual(['Milk']);
  });

  it('words not saved yet in this tab are kept when the other tab’s arrive, and reach it', () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    write(two.store, 'Bread');
    one.store.flush();
    expect(texts(two.store)).toEqual(['Bread', 'Milk']);
    two.store.flush();
    expect(texts(one.store)).toEqual(['Bread', 'Milk']);
    expect(b.d.get(KEY)).toContain('Bread');
    expect(b.d.get(KEY)).toContain('Milk');
  });

  it('nothing arrives in the middle of a drag; it comes once the block is dropped', async () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    const [id] = two.store.getState().board.order;
    two.store.startDrag('card', id, 0, 0);
    two.store.moveDrag(40, 0, null);
    write(one.store, 'Bread');
    one.store.flush();
    write(one.store, 'Eggs');
    one.store.flush();
    expect(texts(two.store)).toEqual(['Milk']);
    two.store.dropDrag(null);
    await Promise.resolve();
    expect(texts(two.store)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('once it was added to an account in another tab it is gone here too, unless this tab has words not saved yet', () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    two.store.flush();
    write(two.store, 'Bread');
    b.clear();
    expect(one.leave).toHaveBeenCalledOnce();
    expect(two.leave).not.toHaveBeenCalled();
    two.store.flush();
    expect(b.d.get(KEY)).toContain('Bread');
  });

  it('other names in the browser’s storage are nothing to it, nor is a save it can’t read', () => {
    const b = browser();
    const one = b.open();
    write(one.store, 'Milk');
    const before = one.store.workspace();
    one.hear({ key: BOARD_KEY, oldValue: null, newValue: null });
    one.hear({ key: null, oldValue: null, newValue: null });
    one.hear({ key: KEY, oldValue: null, newValue: '{"version":99}' });
    expect(one.leave).not.toHaveBeenCalled();
    expect(one.store.workspace()).toBe(before);
  });
});

describe('an old trial tab', () => {
  it('that missed the other tab’s save (frozen, or kept by Back) adds to it instead of writing over it, and shows it', async () => {
    const b = browser();
    const [old, newer] = [b.open(), b.open()];
    write(newer.store, 'Milk');
    old.deaf = true;
    write(newer.store, 'Bread');
    newer.store.flush();
    write(old.store, 'Eggs');
    old.store.flush();
    await Promise.resolve();
    expect(texts(old.store)).toEqual(['Bread', 'Eggs', 'Milk']);
    expect(texts(newer.store)).toEqual(['Bread', 'Eggs', 'Milk']);
    for (const word of ['Milk', 'Bread', 'Eggs']) expect(b.d.get(KEY)).toContain(word);
  });

  it('saving in the middle of a drag keeps what the other tab saved meanwhile', async () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    write(two.store, 'Bread');
    const [id] = two.store.getState().board.order;
    two.store.startDrag('card', id, 0, 0);
    two.store.moveDrag(40, 0, null);
    write(one.store, 'Eggs');
    one.store.flush();
    two.store.flush();
    two.store.dropDrag(null);
    await Promise.resolve();
    for (const word of ['Milk', 'Bread', 'Eggs']) expect(b.d.get(KEY)).toContain(word);
    expect(texts(one.store)).toEqual(['Bread', 'Eggs', 'Milk']);
    expect(texts(two.store)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('still running an older version: a newer version’s save is never written over, and it says so', async () => {
    const b = browser();
    const newer = '{"version":99,"home":"home","boards":{}}';
    for (const heard of [true, false]) {
      const old = b.open();
      write(old.store, 'Milk');
      old.deaf = !heard;
      b.device.setItem(KEY, newer);
      write(old.store, 'Bread');
      old.store.flush();
      await Promise.resolve();
      old.store.flush();
      write(old.store, 'Eggs');
      old.store.flush();
      expect(b.d.get(KEY)).toBe(newer);
      expect(old.newer).toHaveBeenCalled();
      old.deaf = true;
      b.clear();
    }
  });

  it('what it deletes stays deleted once it has taken the other tab’s words', () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    const [id] = two.store.getState().board.order;
    two.store.deleteCard(id);
    two.store.flush();
    expect(texts(one.store)).toEqual([]);
    expect(b.d.get(KEY)).not.toContain('Milk');
  });
});

describe('what a tab doesn’t know about yet', () => {
  it('missed one save, then hears the next: the missed words stay in both', () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    two.deaf = true;
    write(one.store, 'Bread');
    one.store.flush();
    two.deaf = false;
    write(one.store, 'Eggs');
    one.store.flush();
    expect(texts(two.store)).toEqual(['Bread', 'Eggs', 'Milk']);
    two.store.flush();
    expect(texts(one.store)).toEqual(['Bread', 'Eggs', 'Milk']);
  });

  it('a save that fails (storage full) isn’t taken as kept: its words aren’t removed by the next tab’s save', async () => {
    const b = browser();
    const [one, two] = [b.open(), b.open()];
    write(one.store, 'Milk');
    one.store.flush();
    two.deaf = true;
    write(one.store, 'Bread');
    one.store.flush();
    write(two.store, 'Eggs');
    b.full.on = true;
    two.store.flush();
    await Promise.resolve();
    b.full.on = false;
    write(two.store, 'Jam');
    two.store.flush();
    await Promise.resolve();
    expect(texts(two.store)).toEqual(['Bread', 'Eggs', 'Jam', 'Milk']);
    for (const word of ['Bread', 'Eggs', 'Jam', 'Milk']) expect(b.d.get(KEY)).toContain(word);
  });

  it('brought back after the trial went into an account: it leaves instead of writing the trial back', () => {
    const b = browser();
    const { store, leave } = b.open();
    write(store, 'Milk');
    store.flush();
    b.tabs[0].deaf = true;
    b.clear();
    const { name } = store.getState().board;
    store.renameBoard('x');
    store.renameBoard(name);
    store.flush();
    expect(b.d.has(KEY)).toBe(false);
    expect(leave).toHaveBeenCalled();
  });

  it('and with words typed since, only those are kept as a new trial', async () => {
    const b = browser();
    const { store } = b.open();
    write(store, 'Milk');
    store.flush();
    b.tabs[0].deaf = true;
    b.clear();
    write(store, 'Bread');
    store.flush();
    await Promise.resolve();
    expect(b.d.get(KEY)).toContain('Bread');
    expect(b.d.get(KEY)).not.toContain('Milk');
    expect(texts(store)).toEqual(['Bread']);
  });
});

describe('whether the trial is kept in this browser', () => {
  it('yes once it is saved, also when it was only opened again', () => {
    const b = browser();
    const { store } = b.open();
    write(store, 'Milk');
    expect(savedHere(store, b.device)).toBe(false);
    store.flush();
    expect(savedHere(store, b.device)).toBe(true);
    expect(savedHere(b.open().store, b.device)).toBe(true);
  });

  it('no when the browser’s storage is full', () => {
    const b = browser();
    const { store } = b.open();
    write(store, 'Milk');
    store.flush();
    b.full.on = true;
    write(store, 'Bread');
    store.flush();
    expect(savedHere(store, b.device)).toBe(false);
  });
});
