import { beforeEach, describe, expect, it, vi } from 'vitest';

// Job 22 (owner report, 2026-10-06): on the published site, sharing a new board made it vanish a few
// seconds later with "“X” is no longer shared with you." Firestore is replaced here by a stand-in
// that behaves like it in the way that matters: a save shows on this device at once (still on its
// way), while the server only knows it once it arrives; and the server checks the rules when a
// watch starts, so watching a shared board before the save that makes you one of its people has
// arrived is refused.

type Data = Record<string, unknown>;
const fs = vi.hoisted(() => {
  const server = new Map<string, Data>();
  const local = new Map<string, Data>();
  let pending: { writes: [string, Data | null][]; done: () => void }[] = [];
  let waiting: (() => void)[] = [];
  const watches = new Set<{
    path: string;
    answered: boolean;
    deliver: () => void;
    refuse: (code?: string) => void;
  }>();
  const kids = (path: string) => [...local.keys()].filter((k) => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/'));
  /** Paths refused whoever asks (a viewer's private links record, say). */
  const denied = new Set<string>();
  /** How many writes each batch or transaction sent. */
  const sizes: number[] = [];
  /** The rules, as in firestore.rules: a shared board (and its people) only for its people. */
  const allowed = (path: string, uid: string) => {
    const m = /^shared\/([^/]+)/.exec(path);
    return !denied.has(path) && (!m || server.has(`shared/${m[1]}/members/${uid}`));
  };
  const isPending = (path: string) => pending.some((p) => p.writes.some(([k]) => k === path));
  const changed = () => Promise.resolve().then(() => watches.forEach((w) => w.deliver()));
  return {
    server,
    local,
    watches,
    uid: 'u1',
    unreachable: false,
    offline: false,
    denied,
    sizes,
    reset() {
      this.unreachable = false;
      this.offline = false;
      server.clear();
      local.clear();
      denied.clear();
      sizes.length = 0;
      pending = [];
      waiting = [];
      watches.clear();
    },
    kids,
    allowed,
    isPending,
    changed,
    write(writes: [string, Data | null][]) {
      sizes.push(writes.length);
      for (const [k, v] of writes) v ? local.set(k, v) : local.delete(k);
      changed();
      return new Promise<void>((done) => pending.push({ writes, done }));
    },
    /** The server answers the watches started since last time, and stops those no longer allowed (checking the rules). */
    answerWatches() {
      for (const w of [...watches]) if (!allowed(w.path, fs.uid)) w.refuse();
      else if (!w.answered) (w.answered = true), w.deliver();
    },
    /** Every watch fails with `code` (the connection, say). */
    fail(code: string) {
      for (const w of [...watches]) w.refuse(code);
    },
    /** The saves on their way arrive. */
    arrive() {
      for (const p of pending.splice(0)) {
        for (const [k, v] of p.writes) v ? server.set(k, v) : server.delete(k);
        p.done();
      }
      waiting.splice(0).forEach((fn) => fn());
      changed();
    },
    waitForPendingWrites: () => (pending.length ? new Promise<void>((done) => waiting.push(done)) : Promise.resolve()),
  };
});

vi.mock('firebase/app', () => ({ initializeApp: () => ({}) }));
vi.mock('firebase/auth', () => ({
  getAuth: () => ({}),
  GoogleAuthProvider: class {},
  onAuthStateChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('firebase/firestore', () => {
  const docSnap = (path: string, fromCache: boolean) => ({
    id: path.split('/').pop(),
    exists: () => fs.local.has(path),
    data: () => fs.local.get(path),
    metadata: { fromCache, hasPendingWrites: fs.isPending(path) },
  });
  return {
    initializeFirestore: () => ({}),
    persistentLocalCache: () => ({}),
    persistentMultipleTabManager: () => ({}),
    doc: (_db: unknown, ...path: string[]) => path.join('/'),
    collection: (_db: unknown, ...path: string[]) => path.join('/'),
    serverTimestamp: () => 0,
    waitForPendingWrites: () => fs.waitForPendingWrites(),
    // The server's answer, checking the rules (only a board's people read its records).
    getDocFromServer: async (ref: string) => {
      if (fs.unreachable) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      if (!fs.allowed(ref, fs.uid)) throw Object.assign(new Error('refused'), { code: 'permission-denied' });
      return { exists: () => fs.server.has(ref), data: () => fs.server.get(ref) };
    },
    writeBatch: () => {
      const writes: [string, Data | null][] = [];
      return {
        set: (ref: string, v: Data, o?: { merge?: boolean }) => void writes.push([ref, o?.merge ? { ...fs.local.get(ref), ...v } : v]),
        update: (ref: string, v: Data) => void writes.push([ref, { ...fs.local.get(ref), ...v }]),
        delete: (ref: string) => void writes.push([ref, null]),
        commit: () => fs.write(writes),
      };
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      if (fs.offline) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      const writes: [string, Data | null][] = [];
      const out = await fn({
        get: async (ref: string) => docSnap(ref, false),
        set: (ref: string, v: Data, o?: { merge?: boolean }) => void writes.push([ref, o?.merge ? { ...fs.local.get(ref), ...v } : v]),
        update: (ref: string, v: Data) => void writes.push([ref, { ...fs.local.get(ref), ...v }]),
        delete: (ref: string) => void writes.push([ref, null]),
      });
      if (writes.length) await fs.write(writes);
      return out;
    },
    onSnapshot: (ref: string, ...args: unknown[]) => {
      const [next, error] = args.filter((a) => typeof a === 'function') as [(s: unknown) => void, (e: unknown) => void];
      const isDoc = ref.split('/').length % 2 === 0;
      const w = {
        path: ref,
        // This person's own list is theirs: answered from the start.
        answered: !ref.startsWith('shared/'),
        deliver: () => {
          if (!fs.watches.has(w)) return;
          const fromCache = !w.answered;
          next(
            isDoc
              ? docSnap(ref, fromCache)
              : {
                  docs: fs.kids(ref).map((k) => docSnap(k, fromCache)),
                  metadata: {
                    fromCache,
                    hasPendingWrites: fs.kids(ref).some(fs.isPending),
                  },
                },
          );
        },
        refuse: (code = 'permission-denied') => {
          fs.watches.delete(w);
          error(Object.assign(new Error(code), { code }));
        },
      };
      fs.watches.add(w);
      // The device's own copy first, as Firestore does.
      Promise.resolve().then(w.deliver);
      return () => void fs.watches.delete(w);
    },
    getDoc: vi.fn(),
    getDocs: async (ref: string) => ({ docs: fs.kids(ref).map((k) => ({ id: k.split('/').pop(), ref: k })) }),
    getDocsFromServer: async (ref: string) => ({ docs: fs.kids(ref).map((k) => ({ id: k.split('/').pop(), ref: k })) }),
    orderBy: vi.fn(),
    query: vi.fn(),
    setDoc: vi.fn(),
    updateDoc: vi.fn(),
    deleteDoc: vi.fn(async () => {}),
  };
});

const { collabRemote, publicPageRemote } = await import('./database');
const { createStore } = await import('../store/store');
const { startSharing } = await import('../store/sharing');
const { serializeShare } = await import('../model/sharing');

const user = {
  uid: 'u1',
  displayName: 'Eric',
  photoURL: null,
} as unknown as Parameters<typeof collabRemote>[0];

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

const ticks = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => fs.reset());

describe('sharing a new board on the published site (job 22)', () => {
  it('the board stays, still shared, when the server refuses to show it for a moment before the share has arrived', async () => {
    const store = createStore(memoryStorage(), (fn) => fn());
    const notices: string[] = [];
    const sharing = startSharing(store, collabRemote(user), {
      client: 'page',
      storage: memoryStorage(),
      onNotice: (t) => notices.push(t),
    });
    await ticks();
    const trip = store.newBoard();
    store.renameBoard('Trip');
    store.addCard('note');

    const sharingIt = sharing.share(trip);
    await ticks();
    // The share shows on this device before it has arrived: its board is watched, and the server,
    // not yet knowing this person is one of its people, refuses.
    fs.answerWatches();
    await ticks();
    fs.arrive();
    await ticks();
    fs.answerWatches();
    await ticks();
    await sharingIt;
    await ticks();

    expect(notices).toEqual([]);
    expect(store.workspace().boards[trip]?.name).toBe('Trip');
    expect(sharing.isShared(trip)).toBe(true);
    expect(store.getState().ui.shares).toMatchObject([{ root: trip, owner: true, people: [{ uid: 'u1' }] }]);
    // Still on the person's list and one of the share's people online.
    expect([...fs.server.keys()].filter((k) => k.includes('/shared/') || k.includes('/members/')).sort()).toHaveLength(2);
  });

  it('refused again once this device’s saves have arrived: it really is no longer shared with them', async () => {
    const backend = collabRemote(user);
    fs.server.set('shared/s1', {
      owner: 'u2',
      root: 'b1',
      link: 'k',
      data: '{}',
      client: '',
      rev: 1,
    });
    const errors: unknown[] = [];
    backend.watchShare(
      's1',
      () => {},
      (e) => errors.push(e),
    );
    await ticks();
    fs.answerWatches();
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(errors).toMatchObject([{ code: 'permission-denied' }]);
  });

  it('joining by link: the same moment of refusal doesn’t take the board away', async () => {
    const owner = createStore(memoryStorage(), (fn) => fn());
    const trip = owner.newBoard();
    owner.renameBoard('Trip');
    fs.server.set('shared/s1', { owner: 'u2', root: trip, link: 'k', data: serializeShare(trip, { [trip]: owner.workspace().boards[trip] }), client: '', rev: 1 });
    fs.server.set('shared/s1/members/u2', { name: 'Ann', photo: null, key: 'k', joinedAt: 0 });
    fs.server.forEach((v, k) => fs.local.set(k, v));
    const store = createStore(memoryStorage(), (fn) => fn());
    const notices: string[] = [];
    const sharing = startSharing(store, collabRemote(user), { client: 'page', storage: memoryStorage(), onNotice: (t) => notices.push(t) });
    await ticks();
    const joining = sharing.join('s1', 'k');
    await ticks();
    fs.answerWatches();
    await ticks();
    fs.arrive();
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(await joining).toBe(trip);
    expect(notices).toEqual([]);
    expect(store.workspace().boards[trip]?.name).toBe('Trip');
    expect(fs.server.has('shared/s1/members/u1')).toBe(true);
  });

  it('the people on a board just shared: the same moment of refusal isn’t passed on', async () => {
    void fs.write([['shared/s1/members/u1', { name: 'Eric', photo: null, key: 'k', joinedAt: 0 }]]);
    const errors: unknown[] = [];
    const seen: string[][] = [];
    collabRemote(user).watchPeople('s1', (people) => seen.push(people.map((p) => p.uid)), (e) => errors.push(e));
    await ticks();
    fs.answerWatches();
    await ticks();
    fs.arrive();
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(errors).toEqual([]);
    expect(seen.at(-1)).toEqual(['u1']);
  });

  it('a photo from anywhere but Google’s photo server isn’t shown, in People or on a comment (review 181-A M2)', async () => {
    const tracker = 'https://tracker.example/pixel.png';
    const google = 'https://lh3.googleusercontent.com/a/ann';
    for (const m of [fs.server, fs.local]) {
      m.set('shared/s1/members/u2', { name: 'Ann', photo: tracker, role: 'edit', joinedAt: 0 });
      m.set('shared/s1/members/u3', { name: 'Bo', photo: google, role: 'edit', joinedAt: 1 });
      m.set('shared/s1/comments/c1', { card: 'c_1', text: 'hi', author: 'u2', name: 'Ann', photo: tracker, at: 0, resolved: false });
    }
    const people: (string | null)[][] = [];
    const comments: (string | null)[][] = [];
    collabRemote(user).watchPeople('s1', (list) => people.push(list.map((p) => p.photo)), () => {});
    collabRemote(user).watchComments('s1', (list) => comments.push(list.map((c) => c.photo)), () => {});
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(people.at(-1)).toEqual([null, google]);
    expect(comments.at(-1)).toEqual([null]);
  });

  it('other errors (no connection, say) are passed on at once', async () => {
    void fs.write([['boards/u1/shared/s1', { joinedAt: 0 }]]);
    const errors: unknown[] = [];
    collabRemote(user).watchShare('s1', () => {}, (e) => errors.push(e));
    await ticks();
    fs.fail('unavailable');
    await ticks();
    expect(errors).toMatchObject([{ code: 'unavailable' }]);
  });

  it('once the server has shown the board, a refusal is believed at once, whatever is still on its way', async () => {
    fs.server.set('shared/s1', { owner: 'u2', root: 'b1', link: 'k', data: '{}', client: '', rev: 1 });
    fs.server.set('shared/s1/members/u1', { name: 'Eric', photo: null, key: 'k', joinedAt: 0 });
    fs.server.forEach((v, k) => fs.local.set(k, v));
    const errors: unknown[] = [];
    collabRemote(user).watchShare('s1', () => {}, (e) => errors.push(e));
    await ticks();
    fs.answerWatches();
    await ticks();
    // A save of this person's own board is still on its way when they are removed.
    void fs.write([['boards/u1', { data: '{}' }]]);
    fs.server.delete('shared/s1/members/u1');
    fs.answerWatches();
    await ticks();
    expect(errors).toMatchObject([{ code: 'permission-denied' }]);
  });

  it('saves that never arrive (another tab’s, say) don’t stop it being watched again after a while', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      void fs.write([['boards/u1', { data: '{}' }]]);
      const errors: unknown[] = [];
      collabRemote(user).watchShare('s1', () => {}, (e) => errors.push(e));
      await ticks();
      fs.answerWatches();
      await ticks();
      expect(fs.watches.size).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect([...fs.watches].filter((w) => w.path === 'shared/s1')).toHaveLength(1);
      fs.answerWatches();
      await ticks();
      expect(errors).toMatchObject([{ code: 'permission-denied' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stopped while waiting: it isn’t watched again', async () => {
    const backend = collabRemote(user);
    void fs.write([['boards/u1/shared/s1', { joinedAt: 0 }]]);
    const errors: unknown[] = [];
    const stop = backend.watchShare(
      's1',
      () => {},
      (e) => errors.push(e),
    );
    await ticks();
    fs.answerWatches();
    await ticks();
    stop();
    fs.arrive();
    await ticks();
    expect(fs.watches.size).toBe(0);
    expect(errors).toEqual([]);
  });
});

describe('joining by link says whether it added the person (owner decision, 2026-10-18)', () => {
  const join = async () => {
    fs.server.set('shared/s1', { owner: 'u2', root: 'b1', link: 'k', data: '{}', client: '', rev: 1 });
    fs.server.set('shared/s1/members/u2', { name: 'Ann', photo: null, key: 'k', joinedAt: 0 });
    const joining = collabRemote(user).join('s1', 'k');
    await ticks();
    fs.arrive();
    return joining;
  };

  it('someone new: yes', async () => {
    expect(await join()).toBe(true);
    expect(fs.server.has('shared/s1/members/u1')).toBe(true);
  });

  it('someone already on it (on a new device, say): no', async () => {
    fs.server.set('shared/s1/members/u1', { name: 'Eric', photo: null, key: 'k', joinedAt: 0 });
    expect(await join()).toBe(false);
    expect(fs.server.has('shared/s1/members/u1')).toBe(true);
  });

  it('when the server can’t say: no, so a refused share never takes them off', async () => {
    fs.unreachable = true;
    expect(await join()).toBe(false);
  });
});

// Job 161 (roles, PR 1): the link key moves from the share (which viewers will be able to read) to
// shared/{id}/private/links (editors only), and joining proves the key in shared/{id}/joins/{uid}
// (read by nobody). These are the shapes rules/share-roles.test.ts checks against firestore.rules.
describe('links in a private record and joining through joins (job 161)', () => {
  /** Lets every save sent while `p` runs arrive (several in a row, one after another). */
  const arrived = async (p: Promise<unknown>) => {
    for (let i = 0; i < 5; i++) {
      await ticks();
      fs.arrive();
    }
    return p;
  };
  const oldShare = { owner: 'u1', root: 'b1', link: 'old-key', data: '{}', client: '', rev: 1 };
  const put = (docs: Record<string, Data>) => {
    for (const [k, v] of Object.entries(docs)) {
      fs.server.set(k, v);
      fs.local.set(k, v);
    }
  };

  it('sharing keeps the key only in the private record; the person who shared it is an editor', async () => {
    await arrived(collabRemote(user).createShare('s1', 'b1', 'k', '{}', 'page'));
    expect(fs.server.get('shared/s1')).toMatchObject({ owner: 'u1', root: 'b1', link: null });
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: 'k' });
    expect(fs.server.get('shared/s1/members/u1')).toEqual({ name: 'Eric', photo: null, role: 'edit', joinedAt: 0 });
    expect(fs.server.has('boards/u1/shared/s1')).toBe(true);
  });

  it('joining writes the key in the joins record, never in the member record', async () => {
    put({ 'shared/s1': { ...oldShare, owner: 'u2' } });
    await arrived(collabRemote(user).join('s1', 'k'));
    expect(fs.server.get('shared/s1/joins/u1')).toEqual({ key: 'k' });
    expect(fs.server.get('shared/s1/members/u1')).toEqual({ name: 'Eric', photo: null, role: 'edit', joinedAt: 0 });
  });

  it('the link comes from the private record, or from the share itself for one from before', async () => {
    put({ 'shared/s1': oldShare, 'shared/s1/members/u1': { name: 'Eric', photo: null, joinedAt: 0 } });
    const links: (string | null)[] = [];
    collabRemote(user).watchShare('s1', (d) => links.push(d?.links?.edit ?? null), () => {});
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(links.at(-1)).toBe('old-key');
    void fs.write([['shared/s1/private/links', { edit: 'new-key' }]]);
    fs.arrive();
    await ticks();
    expect(links.at(-1)).toBe('new-key');
    void fs.write([
      ['shared/s1/private/links', { edit: null }],
      ['shared/s1', { ...oldShare, link: null }],
    ]);
    fs.arrive();
    await ticks();
    expect(links.at(-1)).toBe(null);
  });

  it('turning the link on or off writes the private record and takes the key out of the share', async () => {
    put({ 'shared/s1': oldShare });
    await arrived(collabRemote(user).makeLink('s1', 'edit', { edit: 'k2', comment: 'c2', view: 'v2' }));
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: 'k2' });
    expect(fs.server.get('shared/s1')).toMatchObject({ link: null, rev: 1 });
    await arrived(collabRemote(user).linksOff('s1'));
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: null });
  });

  it('removing someone takes their records and changes a link that is on (moved out of a share from before)', async () => {
    put({ 'shared/s1': oldShare, 'shared/s1/members/u2': { name: 'Ann', photo: null, key: 'old-key', joinedAt: 0 }, 'shared/s1/joins/u2': { key: 'old-key' } });
    await arrived(collabRemote(user).removePerson('s1', 'u2', { edit: 'k2', comment: 'c2', view: 'v2' }));
    expect(fs.server.has('shared/s1/members/u2')).toBe(false);
    expect(fs.server.has('shared/s1/joins/u2')).toBe(false);
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: 'k2' });
    expect(fs.server.get('shared/s1')).toMatchObject({ link: null });
  });

  it('removing someone while the link is off leaves it off', async () => {
    put({ 'shared/s1': { ...oldShare, link: null }, 'shared/s1/private/links': { edit: null }, 'shared/s1/members/u2': { name: 'Ann', photo: null, role: 'edit', joinedAt: 0 } });
    await arrived(collabRemote(user).removePerson('s1', 'u2', { edit: 'k2', comment: 'c2', view: 'v2' }));
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: null });
    expect(fs.server.has('shared/s1/members/u2')).toBe(false);
  });

  it('leaving takes the joins record too', async () => {
    put({ 'shared/s1/joins/u1': { key: 'k' } });
    await arrived(collabRemote(user).leave('s1'));
    expect(fs.server.has('shared/s1/joins/u1')).toBe(false);
  });

  it('deleting a shared board takes its links and everyone’s joins records', async () => {
    put({
      'shared/s1': { ...oldShare, link: null },
      'shared/s1/private/links': { edit: 'k' },
      'shared/s1/members/u1': { name: 'Eric', photo: null, role: 'edit', joinedAt: 0 },
      'shared/s1/members/u2': { name: 'Ann', photo: null, role: 'edit', joinedAt: 0 },
      'shared/s1/joins/u2': { key: 'k' },
    });
    await arrived(collabRemote(user).deleteShare('s1', 'u1'));
    expect([...fs.server.keys()].filter((k) => k.startsWith('shared/'))).toEqual([]);
  });

  // Code review (high): comments can be written online already, and two records per person
  // overflowed a batch (at most 500 writes) sooner than before.
  it('deleting a shared board takes its comments too, and never sends more than 500 writes at once', async () => {
    const docs: Record<string, Data> = { 'shared/s1': { ...oldShare, link: null }, 'shared/s1/private/links': { edit: 'k' } };
    for (let i = 0; i < 300; i++) {
      docs[`shared/s1/members/m${i}`] = { name: 'M', photo: null, role: 'edit', joinedAt: 0 };
      docs[`shared/s1/joins/m${i}`] = { key: 'k' };
      docs[`shared/s1/comments/c${i}`] = { card: 'c_1', text: 'hi', author: 'm1', name: 'M', photo: null, at: 0, resolved: false };
    }
    put(docs);
    await arrived(collabRemote(user).deleteShare('s1', 'u1'));
    expect([...fs.server.keys()].filter((k) => k.startsWith('shared/'))).toEqual([]);
    expect(Math.max(...fs.sizes)).toBeLessThanOrEqual(500);
  });

  // Code review (high): a share whose key is kept in the private record (link: null in the share)
  // must not show its link as off before that record has answered (a click on "Turn link on" then
  // would replace a working link).
  it('the link isn’t given as off before the private record has answered', async () => {
    put({ 'shared/s1': { ...oldShare, link: null }, 'shared/s1/members/u1': { name: 'Eric', photo: null, role: 'edit', joinedAt: 0 } });
    fs.server.set('shared/s1/private/links', { edit: 'k' });
    const links: (string | null | undefined)[] = [];
    collabRemote(user).watchShare('s1', (d) => links.push(d?.links?.edit), () => {});
    await ticks();
    expect(links.length).toBeGreaterThan(0);
    expect(links).not.toContain(null);
    fs.local.set('shared/s1/private/links', { edit: 'k' });
    fs.answerWatches();
    await ticks();
    expect(links.at(-1)).toBe('k');
    expect(links).not.toContain(null);
  });

  it('once the private record is refused (no longer an editor, say), its key isn’t offered any more', async () => {
    put({ 'shared/s1': { ...oldShare, link: null }, 'shared/s1/members/u1': { name: 'Eric', photo: null, role: 'edit', joinedAt: 0 }, 'shared/s1/private/links': { edit: 'k' } });
    const links: (string | null | undefined)[] = [];
    collabRemote(user).watchShare('s1', (d) => links.push(d?.links?.edit), () => {});
    await ticks();
    fs.answerWatches();
    await ticks();
    expect(links.at(-1)).toBe('k');
    // Made a viewer (the person who shared it lowered them).
    for (const m of [fs.server, fs.local]) m.set('shared/s1/members/u1', { name: 'Eric', photo: null, role: 'view', joinedAt: 0 });
    fs.denied.add('shared/s1/private/links');
    fs.answerWatches();
    await ticks();
    void fs.write([['shared/s1', { ...oldShare, link: null, rev: 2 }]]);
    await ticks();
    expect(links.at(-1)).toBe(null);
  });

  it('createShare, leave and unpublish reject immediately when offline instead of hanging forever', async () => {
    fs.offline = true;
    await expect(collabRemote(user).createShare('s1', 'b1', 'k1', '{}', 'c1')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(collabRemote(user).leave('s1')).rejects.toMatchObject({ code: 'unavailable' });
    await expect(publicPageRemote(user).unpublish('b1', 'pub12345678901234567890')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('unpublish removes the public page and index and writes tombstones in one transaction online', async () => {
    const pid = 'pub12345678901234567890';
    put({
      [`published/${pid}`]: { data: '{}', updatedAt: 0 },
      [`published/${pid}/private/meta`]: { owner: 'u1', boardId: 'b1' },
      'boards/u1/published/b1': { pid, publishedAt: 0 },
    });
    await arrived(publicPageRemote(user).unpublish('b1', pid));
    expect(fs.server.has(`published/${pid}`)).toBe(false);
    expect(fs.server.has('boards/u1/published/b1')).toBe(false);
    expect(fs.server.get(`published/${pid}/private/meta`)).toMatchObject({ unpublished: true });
    expect(fs.server.has(`boards/u1/publishedTombstones/${pid}`)).toBe(true);
  });
});
