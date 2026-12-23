import { describe, expect, it } from 'vitest';
import { createBoard } from '../model/board';
import { accountKeys } from './account';
import { markOpen, openPages, unsentKey, unsentStore } from './ownUnsent';

function memory(full = false) {
  const d = new Map<string, string>();
  return {
    get length() {
      return d.size;
    },
    key: (i: number) => [...d.keys()][i] ?? null,
    getItem: (k: string) => d.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (full) throw new Error('full');
      d.set(k, v);
    },
    removeItem: (k: string) => void d.delete(k),
  };
}
const ws = (name: string) => ({ home: 'home', boards: { home: { ...createBoard(), name } } });

describe('changes not online yet, kept on the device', () => {
  it('a later start finds them; they go once sent, but not when newer ones were kept meanwhile', () => {
    const storage = memory();
    const a = unsentStore(storage, 'u', 'a');
    expect(a.keep(1, ws('was'), ws('now'))).toBe(true);
    expect(a.left()).toEqual([]);
    const b = unsentStore(storage, 'u', 'b');
    expect(b.left().map((u) => [u.client, u.n, u.base?.boards.home.name, u.mine.boards.home.name])).toEqual([['a', 1, 'was', 'now']]);
    a.keep(2, ws('was'), ws('later'));
    a.sent(1);
    expect(b.left()).toHaveLength(1);
    a.sent(2);
    expect(b.left()).toEqual([]);
  });

  it('says so when the device has no room', () => {
    expect(unsentStore(memory(true), 'u', 'a').keep(1, null, ws('x'))).toBe(false);
  });

  it('an open page is known by its lock; without locks no page is taken for open', async () => {
    const names: string[] = [];
    const locks = {
      request: (name: string) => (names.push(name), new Promise(() => {})),
      query: async () => ({ held: [...names, 'something-else'].map((name) => ({ name })) }),
    } as unknown as LockManager;
    markOpen('a', locks);
    expect([...(await openPages(locks))]).toEqual(['a']);
    expect([...(await openPages({ query: () => Promise.reject(new Error('no')) } as unknown as LockManager))]).toEqual([]);
  });

  it('deleting the account clears its own, never another account’s', () => {
    const keys = [`${unsentKey('u')}a:1`, `${unsentKey('other')}a:1`];
    expect(accountKeys(keys, 'u', [], null)).toEqual([keys[0]]);
  });
});

it('damaged ones are skipped, not taken for “nothing was online”', () => {
  const storage = memory();
  const good = { client: 'x', n: 1, mine: '' };
  unsentStore(storage, 'u', 'x').keep(1, null, ws('now'));
  const raw = JSON.parse(storage.getItem(storage.key(0)!)!);
  storage.setItem(`${unsentKey('u')}y:1`, JSON.stringify({ ...raw, ...{ base: 123 } }));
  storage.setItem(`${unsentKey('u')}z:1`, JSON.stringify(good));
  expect(unsentStore(storage, 'u', 'b').left().map((u) => u.base)).toEqual([null]);
});
