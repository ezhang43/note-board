import { beforeEach, describe, expect, it, vi } from 'vitest';

// Stop sharing / deleting a shared board (job share-delete-comments, owner OK 2026-11-30): a delete
// that fails part-way (offline, refused, the tab closed) must never leave a share that still works
// for the people on it with its comments already gone. Firestore is replaced by a stand-in server
// that applies each batch or transaction all at once or not at all, can be made to fail the Nth
// one, and checks the deletes as firestore.rules does (simplified to what deleteShare needs).

type Data = Record<string, unknown>;
const fs = vi.hoisted(() => {
  const server = new Map<string, Data>();
  /** lostAt: that write is applied on the server but its answer never arrives (the connection drops). */
  /** heldAt: that write waits on the device (the connection lost) until `held` settles, then goes. */
  const state = { commits: 0, failAt: 0, lostAt: 0, heldAt: 0, held: Promise.resolve(), sizes: [] as number[], offline: false, before: null as null | ((n: number) => void) };
  const kids = (path: string) => [...server.keys()].filter((k) => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/'));
  /** Whether `me` may delete `path`, given the records before and after the whole write (as the rules see it). */
  const mayDelete = (path: string, me: string, before: Map<string, Data>, after: Map<string, Data>) => {
    const m = /^shared\/([^/]+)(?:\/([^/]+)\/([^/]+))?$/.exec(path);
    if (!m) return true; // boards/{me}/shared/{id}: their own list
    const share = `shared/${m[1]}`;
    const owner = before.get(share)?.owner === me;
    const [, , kind, key] = m;
    if (!kind) return owner;
    if (kind === 'comments') return owner || before.get(path)?.author === me;
    if (kind === 'joins') return key === me || owner;
    if (kind === 'private') return owner && !after.has(share);
    if (kind === 'members') {
      if (key === me) return true;
      const links = after.get(`${share}/private/links`) ?? {};
      const off = ['edit', 'comment', 'view'].every((r) => links[r] == null) && after.get(share)?.link == null;
      return owner && (!after.has(share) || off);
    }
    return false;
  };
  return {
    server,
    state,
    kids,
    reset() {
      server.clear();
      state.commits = 0;
      state.failAt = 0;
      state.lostAt = 0;
      state.heldAt = 0;
      state.held = Promise.resolve();
      state.sizes.length = 0;
      state.offline = false;
      state.before = null;
    },
    /** One batch or transaction: all its writes, or none (failing when asked, or refused by the rules). */
    async commit(writes: [string, Data | null][]) {
      state.commits++;
      state.before?.(state.commits);
      state.sizes.push(writes.length);
      if (writes.length > 500) throw Object.assign(new Error('too many'), { code: 'invalid-argument' });
      if (state.commits === state.heldAt) await state.held;
      if (state.commits === state.failAt) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      const after = new Map(server);
      for (const [k, v] of writes) v ? after.set(k, v) : after.delete(k);
      for (const [k, v] of writes) if (!v && !mayDelete(k, 'u1', server, after)) throw Object.assign(new Error('refused'), { code: 'permission-denied' });
      server.clear();
      after.forEach((v, k) => server.set(k, v));
      if (state.commits === state.lostAt) throw Object.assign(new Error('offline'), { code: 'unavailable' });
    },
  };
});

vi.mock('firebase/app', () => ({ initializeApp: () => ({}) }));
vi.mock('firebase/auth', () => ({ getAuth: () => ({}), GoogleAuthProvider: class {}, onAuthStateChanged: vi.fn(), signInWithPopup: vi.fn(), signOut: vi.fn(), deleteUser: vi.fn() }));
vi.mock('firebase/firestore', () => {
  const ops = (writes: [string, Data | null][]) => ({
    set: (ref: string, v: Data, o?: { merge?: boolean }) => void writes.push([ref, o?.merge ? { ...fs.server.get(ref), ...v } : v]),
    update: (ref: string, v: Data) => void writes.push([ref, { ...fs.server.get(ref), ...v }]),
    delete: (ref: string) => void writes.push([ref, null]),
  });
  const snap = (path: string) => ({ id: path.split('/').pop(), ref: path, exists: () => fs.server.has(path), data: () => fs.server.get(path) });
  return {
    initializeFirestore: () => ({}),
    persistentLocalCache: () => ({}),
    persistentMultipleTabManager: () => ({}),
    doc: (_db: unknown, ...path: string[]) => path.join('/'),
    collection: (_db: unknown, ...path: string[]) => path.join('/'),
    serverTimestamp: () => 0,
    writeBatch: () => {
      const writes: [string, Data | null][] = [];
      return { ...ops(writes), commit: () => fs.commit(writes) };
    },
    runTransaction: async (_db: unknown, fn: (tx: unknown) => Promise<unknown>) => {
      const writes: [string, Data | null][] = [];
      const out = await fn({ get: async (ref: string) => snap(ref), ...ops(writes) });
      if (writes.length) await fs.commit(writes);
      return out;
    },
    getDocs: vi.fn(),
    getDocsFromServer: async (ref: string) => {
      if (fs.state.offline) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      // As the rules do: only the people on a share read its records (the owner's own record goes with the share).
      const share = /^shared\/([^/]+)\//.exec(ref)?.[1];
      if (share && !fs.server.has(`shared/${share}/members/u1`)) throw Object.assign(new Error('refused'), { code: 'permission-denied' });
      return { docs: fs.kids(ref).map(snap) };
    },
    deleteDoc: async (ref: string) => void fs.server.delete(ref),
    onSnapshot: vi.fn(),
    getDoc: vi.fn(),
    getDocFromServer: async (ref: string) => {
      if (fs.state.offline) throw Object.assign(new Error('offline'), { code: 'unavailable' });
      // As the rules do: only the people on a share read it.
      const share = /^shared\/([^/]+)$/.exec(ref)?.[1];
      if (share && !fs.server.has(`shared/${share}/members/u1`)) throw Object.assign(new Error('refused'), { code: 'permission-denied' });
      return snap(ref);
    },
    setDoc: vi.fn(),
    updateDoc: vi.fn(),
    addDoc: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    deleteField: vi.fn(),
    waitForPendingWrites: vi.fn(),
    clearIndexedDbPersistence: vi.fn(),
    terminate: vi.fn(),
  };
});

const { collabRemote } = await import('./database');
const owner = collabRemote({ uid: 'u1', displayName: 'Eric', photoURL: null } as unknown as Parameters<typeof collabRemote>[0]);

/** alice's (u1's) share s1 with `people` others on it and `comments` comments. */
function seed(people: number, comments: number) {
  fs.server.set('shared/s1', { owner: 'u1', root: 'b1', link: null, data: '{}', client: 'p', rev: 1 });
  fs.server.set('shared/s1/private/links', { edit: 'edit-key-0123456789', comment: 'comment-key-0123456', view: null });
  fs.server.set('boards/u1/shared/s1', { joinedAt: 0 });
  for (const uid of ['u1', ...Array.from({ length: people }, (_, i) => `p${i}`)]) {
    fs.server.set(`shared/s1/members/${uid}`, { name: uid, photo: null, role: 'edit', joinedAt: 0 });
    fs.server.set(`shared/s1/joins/${uid}`, { key: 'k' });
  }
  for (let i = 0; i < comments; i++) fs.server.set(`shared/s1/comments/c${i}`, { card: 'c_1', text: 'hi', author: 'p0', name: 'p0', photo: null, at: 0, resolved: false });
}
const count = (kind: string) => fs.kids(`shared/s1/${kind}`).length;
const sharedLeft = () => [...fs.server.keys()].filter((k) => k.startsWith('shared/'));

/**
 * What a second device (someone else on it) can still see: nothing once they are off it or it is
 * gone, else the board and every one of its comments.
 */
function stillOpenWithAllComments(people: number, comments: number) {
  const open = fs.server.has('shared/s1') && count('members') > 1;
  // Someone else still on it (part of the people already taken off, say) still sees every comment.
  if (open) expect(count('comments')).toBe(comments);
  if (open && people < 100) expect(count('members')).toBe(people + 1);
  return open;
}

beforeEach(() => fs.reset());

describe('deleting a shared board (Stop sharing)', () => {
  it('a small share goes all at once: the share, its links, people, joins and comments, then the owner’s list entry', async () => {
    seed(3, 20);
    await owner.deleteShare('s1');
    expect(sharedLeft()).toEqual([]);
    expect(fs.server.has('boards/u1/shared/s1')).toBe(false);
    expect(fs.state.sizes).toEqual([20 + 4 * 2 + 2]);
  });

  it('a small share that fails to delete keeps every comment, still open to everyone on it (nothing half done)', async () => {
    // Whichever write fails (the first, or a later one if there were several).
    for (let failAt = 1; failAt <= 3; failAt++) {
      fs.reset();
      seed(3, 20);
      fs.state.failAt = failAt;
      const done = await owner.deleteShare('s1').then(
        () => true,
        () => false,
      );
      if (done) {
        // Only when the failure was due after the one write it takes.
        expect(fs.state.sizes).toHaveLength(1);
        continue;
      }
      expect(stillOpenWithAllComments(3, 20)).toBe(true);
      expect(count('joins')).toBe(4);
      expect(fs.server.has('shared/s1/private/links')).toBe(true);
    }
  });

  it('without a connection it fails at once and deletes nothing (not from an out-of-date offline copy)', async () => {
    seed(3, 20);
    fs.state.offline = true;
    await expect(owner.deleteShare('s1')).rejects.toMatchObject({ code: 'unavailable' });
    expect(fs.state.commits).toBe(0);
    expect(stillOpenWithAllComments(3, 20)).toBe(true);
    expect(fs.server.has('boards/u1/shared/s1')).toBe(true);
  });

  it('a big share: someone who joined, or a comment posted, just as Stop sharing was pressed goes too', async () => {
    seed(250, 700);
    fs.state.before = (n) => {
      // Before the links go off: Dave joins. Before the others go: he comments.
      if (n === 1) fs.server.set('shared/s1/members/dave', { name: 'Dave', photo: null, role: 'edit', joinedAt: 0 }), fs.server.set('shared/s1/joins/dave', { key: 'k' });
      if (n === 2) fs.server.set('shared/s1/comments/late', { card: 'c_1', text: 'hi', author: 'dave', name: 'Dave', photo: null, at: 0, resolved: false });
    };
    await owner.deleteShare('s1');
    expect(sharedLeft()).toEqual([]);
  });

  it('a big share (more than one batch can hold) goes in steps, and every step is safe to fail at', async () => {
    for (let failAt = 1; failAt <= 12; failAt++) {
      fs.reset();
      seed(250, 700);
      fs.state.failAt = failAt;
      const done = await owner.deleteShare('s1').then(
        () => true,
        () => false,
      );
      expect(Math.max(...fs.state.sizes)).toBeLessThanOrEqual(500);
      if (done) {
        expect(sharedLeft()).toEqual([]);
        continue;
      }
      // Either it is still open to the others with every comment, or they are off it, no link lets
      // anyone back in, and only the owner (who is deleting it) can still see it.
      if (!stillOpenWithAllComments(250, 700)) {
        expect(fs.kids('shared/s1/members')).toEqual(['shared/s1/members/u1']);
        const links = fs.server.get('shared/s1/private/links');
        if (links) expect([links.edit, links.comment, links.view]).toEqual([null, null, null]);
      }
    }
  });

  it('a big share that fails after some comments went is closed to everyone else first', async () => {
    seed(250, 700);
    // 1: links off; 2: the others off (500 records at most a batch: 2 batches); then comments.
    fs.state.failAt = 5;
    await expect(owner.deleteShare('s1')).rejects.toBeTruthy();
    expect(count('comments')).toBeLessThan(700);
    expect(fs.server.has('shared/s1')).toBe(true);
    expect(fs.kids('shared/s1/members')).toEqual(['shared/s1/members/u1']);
    expect(fs.server.get('shared/s1/private/links')).toEqual({ edit: null, comment: null, view: null });
  });

  it('a big share that fails before any comment went keeps them all', async () => {
    seed(250, 700);
    fs.state.failAt = 1;
    await expect(owner.deleteShare('s1')).rejects.toBeTruthy();
    expect(stillOpenWithAllComments(250, 700)).toBe(true);
  });

  it('Stop sharing again after a failure finishes it cleanly, small or big', async () => {
    for (const [people, comments, failAt] of [
      [3, 20, 1],
      [250, 700, 5],
      [250, 700, 2],
    ]) {
      fs.reset();
      seed(people, comments);
      fs.state.failAt = failAt;
      await expect(owner.deleteShare('s1')).rejects.toBeTruthy();
      fs.state.failAt = 0;
      await owner.deleteShare('s1');
      expect(sharedLeft()).toEqual([]);
      expect(fs.server.has('boards/u1/shared/s1')).toBe(false);
    }
  });

  it('a share from before roles (key kept in the share itself) is closed too before its comments go', async () => {
    seed(250, 700);
    fs.server.set('shared/s1', { ...fs.server.get('shared/s1'), link: 'old-key-0123456789' });
    fs.server.set('shared/s1/private/links', { edit: null });
    fs.state.failAt = 5;
    await expect(owner.deleteShare('s1')).rejects.toBeTruthy();
    expect(fs.server.get('shared/s1')?.link).toBeNull();
    expect(fs.kids('shared/s1/members')).toEqual(['shared/s1/members/u1']);
    fs.state.failAt = 0;
    await owner.deleteShare('s1');
    expect(sharedLeft()).toEqual([]);
  });

  it('a big share: a comment the owner posts from another device while the comments go, goes too', async () => {
    seed(250, 700);
    // 1: links off; 2-3: the others off; 4-5: the comments read before; then what is left with the rest.
    fs.state.before = (n) => {
      if (n === 5) fs.server.set('shared/s1/comments/mine', { card: 'c_1', text: 'hi', author: 'u1', name: 'Eric', photo: null, at: 0, resolved: false });
    };
    await owner.deleteShare('s1');
    expect(sharedLeft()).toEqual([]);
    // Read again right before the last write, and gone with it: the share, its links, the owner's records.
    expect(fs.state.sizes.at(-1)).toBe(1 + 4);
  });

  it('a big share: a step left waiting by a lost connection goes once it is back, and the delete carries on to the end', async () => {
    seed(250, 700);
    let back = () => {};
    // 1: links off; 2: the first of the others off waits until the connection is back.
    fs.state.heldAt = 2;
    fs.state.held = new Promise<void>((done) => (back = done));
    let finished = false;
    const deleting = owner.deleteShare('s1').then(() => (finished = true));
    await new Promise((r) => setTimeout(r, 0));
    expect(fs.state.commits).toBe(2);
    expect(finished).toBe(false);
    expect(count('comments')).toBe(700);
    back();
    await deleting;
    expect(sharedLeft()).toEqual([]);
    expect(fs.server.has('boards/u1/shared/s1')).toBe(false);
  });

  it('a delete the server made but whose answer was lost: trying again takes it off the owner’s list and is done', async () => {
    for (const [people, comments, lostAt] of [
      [3, 20, 1],
      [250, 700, 6],
    ]) {
      fs.reset();
      seed(people, comments);
      fs.state.lostAt = lostAt;
      await expect(owner.deleteShare('s1')).rejects.toBeTruthy();
      expect(sharedLeft()).toEqual([]);
      expect(fs.server.has('boards/u1/shared/s1')).toBe(true);
      fs.state.lostAt = 0;
      await owner.deleteShare('s1');
      expect(fs.server.has('boards/u1/shared/s1')).toBe(false);
    }
  });

  it('already deleted from another tab (a delete sent when it was closed): taken off the owner’s list, before or after the read', async () => {
    const goneByThen = () => sharedLeft().forEach((k) => fs.server.delete(k));
    for (const [people, comments, at] of [
      [0, 0, 0],
      [3, 20, 1],
      [250, 700, 6],
    ]) {
      fs.reset();
      seed(people, comments);
      if (at === 0) goneByThen();
      // Lands just before this delete's write (the last one, for a big share).
      else fs.state.before = (n) => n === at && goneByThen();
      await owner.deleteShare('s1');
      expect(sharedLeft()).toEqual([]);
      expect(fs.server.has('boards/u1/shared/s1')).toBe(false);
    }
  });

  it('refused while the share is still there (the owner no longer on it): the owner’s list entry stays and it fails', async () => {
    seed(3, 20);
    fs.server.delete('shared/s1/members/u1');
    await expect(owner.deleteShare('s1')).rejects.toMatchObject({ code: 'permission-denied' });
    expect(fs.server.has('shared/s1')).toBe(true);
    expect(fs.server.has('boards/u1/shared/s1')).toBe(true);
  });

  it('someone on a share who isn’t its owner is refused: their list entry stays and nothing goes (job share-delete-notes)', async () => {
    for (const [people, comments] of [
      [3, 20],
      [250, 700],
    ]) {
      fs.reset();
      seed(people, comments);
      fs.server.set('shared/s1', { ...fs.server.get('shared/s1'), owner: 'u9' });
      const before = [...fs.server.keys()].sort();
      await expect(owner.deleteShare('s1')).rejects.toMatchObject({ code: 'permission-denied' });
      expect([...fs.server.keys()].sort()).toEqual(before);
      expect(fs.server.has('boards/u1/shared/s1')).toBe(true);
    }
  });

  it('a failure says whether something was already deleted: never for a small share, and for a big one once people or comments went', async () => {
    for (const [people, comments, failAt, partial] of [
      [3, 20, 1, false],
      [250, 700, 1, false],
      [250, 700, 2, false],
      [250, 700, 3, true],
      [250, 700, 5, true],
    ] as const) {
      fs.reset();
      seed(people, comments);
      fs.state.failAt = failAt;
      const e = await owner.deleteShare('s1').then(
        () => null,
        (x: { partial?: boolean }) => x,
      );
      expect(e, `failAt ${failAt}`).toBeTruthy();
      expect(e?.partial === true, `failAt ${failAt}`).toBe(partial);
    }
  });
});
