import { describe, expect, it, vi } from 'vitest';
import { BOARD_KEY } from '../model/persist';
import { TRIAL, trialStorage } from '../model/trialKey';
import { createStore, type Store } from './store';
import { followOtherTabs, savedHere } from './trialTabs';

// A board tried before signing in, open in several tabs of one browser, and whether it is really kept there.

const KEY = TRIAL + BOARD_KEY;

/** One browser: what a tab writes, every other tab hears about, as a browser tells them. */
function browser() {
  const d = new Map<string, string>();
  const tabs: { store: Store; hear: (e: { key: string | null; oldValue: string | null; newValue: string | null }) => void; leave: ReturnType<typeof vi.fn> }[] = [];
  const full = { on: false };
  const put = (from: number, key: string, value: string | null) => {
    const old = d.get(key) ?? null;
    if (value === old) return;
    if (value === null) d.delete(key);
    else d.set(key, value);
    tabs.forEach((t, i) => i !== from && t.hear({ key, oldValue: old, newValue: value }));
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
      const store = createStore(trialStorage(storageOf(tabs.length)), (fn) => fn());
      const leave = vi.fn();
      tabs.push({ store, hear: followOtherTabs(store, leave), leave });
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
