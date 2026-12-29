import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCard, createBoard } from '../model/board';
import { createBoardCard, createCard } from '../model/cards';
import { serializeBoard } from '../model/persist';
import type { Board, NoteCard } from '../model/types';
import { readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
import { unsentStore } from './ownUnsent';
import { createStore } from './store';
import { ownBoardsGuard } from './sharing';
import { ONLINE_LIMIT, SAVE_WAIT_MS, startSync, SYNC_DELAY, SYNC_RETRY_MS, type Remote, type RemoteDoc, type SaveState } from './sync';

// Launch review item 1 (owner yes 2026-12-23): work done on two devices is combined, never replaced.
// A pretend server with several devices, each online or not. A save reads the newest copy and
// combines with it in one step, as a Firestore transaction does, and fails while offline.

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
  };
}

const note = (id: string, text: string): NoteCard => ({ ...(createCard('note', id) as NoteCard), text });
const withNote = (b: Board, id: string, text: string) => addCard(b, note(id, text), { type: 'loose', x: Object.keys(b.cards).length * 400, y: 0 });

const setNote = (b: Board, id: string, text: string): Board => ({ ...b, cards: { ...b.cards, [id]: { ...b.cards[id], text } as NoteCard } });

function start(): Workspace {
  return { home: 'home', boards: { home: withNote(createBoard(), 'n1', 'one'), trip: withNote({ ...createBoard(), name: 'Trip' }, 't1', 'trip') } };
}

function server(first: Workspace) {
  let at = 1;
  let doc: RemoteDoc = { data: serializeWorkspace(first), client: 'first', at };
  const pages = new Set<{ online: boolean; tell: () => void }>();
  let hold: Promise<void> | null = null;
  let lose = false;
  return {
    boards: () => readWorkspace(doc.data)!.ws,
    put(ws: Workspace, saves: Record<string, number>) {
      doc = { data: serializeWorkspace(ws), client: 'laptop', at: ++at, saves };
    },
    texts: () => Object.values(readWorkspace(doc.data)!.ws.boards).flatMap((b) => Object.values(b.cards).map((c) => (c as NoteCard).text)).sort(),
    holdSaves(p: Promise<void> | null) {
      hold = p;
    },
    /** The next save gets in, but the page is told the connection went. */
    loseNextAnswer() {
      lose = true;
    },
    device(storage = memory()) {
      let cached: RemoteDoc = doc;
      let n = 0;
      const open = (online = true, openPages?: ReadonlySet<string>) => {
        const client = `page-${Math.random()}-${n++}`;
        const store = createStore(storage, (fn) => fn());
        let listener: ((d: RemoteDoc | null) => void) | null = null;
        const page = {
          online,
          tell: () => {
            if (!page.online) return;
            cached = doc;
            listener?.(doc);
          },
        };
        const remote: Remote = {
          watch(onChange) {
            listener = onChange;
            pages.add(page);
            onChange(page.online ? doc : { ...cached, cached: true });
            if (page.online) cached = doc;
            return () => {
              listener = null;
              pages.delete(page);
            };
          },
          async write(mine, combine) {
            if (hold) await hold;
            if (!page.online) throw Object.assign(new Error('offline'), { code: 'unavailable' });
            const readAt = doc.at;
            const data = combine(doc);
            if (data === null) throw Object.assign(new Error('unreadable'), { code: 'unreadable' });
            if (data !== doc.data) {
              doc = { data, client: mine.client, at: ++at, saves: { ...doc.saves, ...mine.also, [mine.client]: mine.save } };
              pages.forEach((p) => queueMicrotask(p.tell));
            }
            if (lose) {
              lose = false;
              throw Object.assign(new Error('no answer'), { code: 'unavailable' });
            }
            return { data, readAt };
          },
        };
        const states: string[] = [];
        const sync = startSync(store, remote, { client, onReady: () => {}, onError: (e) => { throw e; }, onSaveState: (s) => states.push(s), unsent: unsentStore(storage, 'u1', client), openPages });
        return {
          store,
          states,
          /** Adds a note, as the person does; gives back its id. */
          add(board: string, text: string) {
            const s = store.storeFor(board);
            const before = new Set(Object.keys(store.workspace().boards[board].cards));
            s.addCard('note');
            const id = Object.keys(store.workspace().boards[board].cards).find((x) => !before.has(x))!;
            s.setNoteText(id, text);
            return id;
          },
          type: (board: string, id: string, text: string) => store.storeFor(board).setNoteText(id, text),
          remove: (id: string) => store.deleteCard(id),
          texts: (board: string) => Object.values(store.workspace().boards[board].cards).map((c) => (c as NoteCard).text).sort(),
          text: (board: string, id: string) => (store.workspace().boards[board]?.cards[id] as NoteCard | undefined)?.text,
          goOnline: () => {
            page.online = true;
            page.tell();
            sync.retry();
          },
          pickUp: sync.pickUp,
          goOffline: () => void (page.online = false),
          close: () => {
            store.flush();
            sync.flush();
            sync.stop();
          },
          /** The page goes for good, as the browser closes it: the last save sets off, and nothing after that runs in order. */
          shut: () => {
            store.flush();
            sync.flush();
          },
        };
      };
      return { open, storage };
    },
  };
}

const settle = async (ms = SYNC_DELAY) => {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a phone edited offline, a laptop edited meanwhile and closed', () => {
  for (const [where, board] of [['the same board', 'home'], ['different boards', 'trip']] as const) {
    it(`keeps both edits on ${where}`, async () => {
      const s = server(start());
      const phone = s.device().open();
      const laptop = s.device().open();
      phone.goOffline();
      phone.add('home', 'phone');
      await settle();
      laptop.add(board, 'laptop');
      await settle();
      laptop.close();
      phone.goOnline();
      await settle();
      expect(s.texts()).toEqual(['laptop', 'one', 'phone', 'trip']);
      expect(phone.texts(board)).toContain('laptop');
      expect(phone.texts('home')).toContain('phone');
      expect(phone.states.at(-1)).toBe('saved');
    });

    it(`keeps both edits on ${where} when the phone was closed offline and opened again later`, async () => {
      const s = server(start());
      const device = s.device();
      const before = device.open();
      before.goOffline();
      before.add('home', 'phone');
      before.close();
      const laptop = s.device().open();
      laptop.add(board, 'laptop');
      await settle();
      laptop.close();
      const phone = device.open();
      await settle();
      expect(s.texts()).toEqual(['laptop', 'one', 'phone', 'trip']);
      expect(phone.texts(board)).toContain('laptop');
      // Sent, so nothing is left waiting on the device.
      expect(Array.from({ length: device.storage.length }, (_, i) => device.storage.key(i)).filter((k) => k?.includes('own-unsent'))).toEqual([]);
    });
  }

  it('opened again while still offline, the phone shows its unsent edit, and sends it once online', async () => {
    const s = server(start());
    const device = s.device();
    const first = device.open();
    first.goOffline();
    first.type('home', 'n1', 'changed on the phone');
    first.close();
    const again = device.open(false);
    expect(again.text('home', 'n1')).toBe('changed on the phone');
    await settle(SYNC_RETRY_MS * 2);
    expect(s.texts()).toEqual(['one', 'trip']);
    again.goOnline();
    await settle(SYNC_RETRY_MS);
    expect(s.texts()).toEqual(['changed on the phone', 'trip']);
  });

  it('two tabs closed offline: the edits of both are sent', async () => {
    const s = server(start());
    const device = s.device();
    const [a, b] = [device.open(), device.open()];
    a.goOffline();
    b.goOffline();
    a.add('home', 'tab a');
    b.add('home', 'tab b');
    a.close();
    b.close();
    device.open();
    await settle();
    expect(s.texts()).toEqual(['one', 'tab a', 'tab b', 'trip']);
  });
});

describe('what each side did is kept as it was meant', () => {
  it('a card deleted on one device stays deleted when the other edited something else', async () => {
    const s = server(start());
    const phone = s.device().open();
    const laptop = s.device().open();
    phone.goOffline();
    phone.add('home', 'phone');
    laptop.remove('n1');
    await settle();
    phone.goOnline();
    await settle();
    expect(s.texts()).toEqual(['phone', 'trip']);
  });

  it('a board deleted on one device goes to Trash, and the other device’s edit elsewhere is kept', async () => {
    const s = server(start());
    const phone = s.device().open();
    const laptop = s.device().open();
    phone.goOffline();
    phone.add('home', 'phone');
    laptop.store.deleteBoard('trip');
    await settle();
    phone.goOnline();
    await settle();
    expect(s.boards().boards.trip).toBeUndefined();
    expect(Object.keys(s.boards().trash ?? {})).toEqual(['trip']);
    expect(s.texts()).toContain('phone');
    expect(Object.keys(phone.store.workspace().trash ?? {})).toEqual(['trip']);
  });

  it('both changed the very same note: the one sent last wins, on both devices', async () => {
    const s = server(start());
    const phone = s.device().open();
    const laptop = s.device().open();
    phone.goOffline();
    phone.type('home', 'n1', 'phone words');
    laptop.type('home', 'n1', 'laptop words');
    await settle();
    phone.goOnline();
    await settle();
    expect(s.texts()).toEqual(['phone words', 'trip']);
    expect(laptop.text('home', 'n1')).toBe('phone words');
  });

  it('edits made at the same moment on two open devices are both kept', async () => {
    const s = server(start());
    const a = s.device().open();
    const b = s.device().open();
    a.add('home', 'A');
    b.add('home', 'B');
    await settle(SYNC_DELAY * 3);
    expect(s.texts()).toEqual(['A', 'B', 'one', 'trip']);
    for (const p of [a, b]) expect(p.texts('home')).toEqual(['A', 'B', 'one']);
  });
});

describe('edits made while a save is on its way', () => {
  it('a card added, sent and then deleted before the answer comes stays deleted', async () => {
    const s = server(start());
    const page = s.device().open();
    let answer = () => {};
    s.holdSaves(new Promise<void>((done) => (answer = done)));
    const x = page.add('home', 'brief');
    await settle();
    page.remove(x);
    s.holdSaves(null);
    answer();
    await settle(SYNC_DELAY * 2);
    expect(page.text('home', x)).toBeUndefined();
    expect(s.texts()).toEqual(['one', 'trip']);
  });

  it('typing goes on over another device’s save, and Undo is kept when nothing on screen changed', async () => {
    const s = server(start());
    const page = s.device().open();
    page.type('home', 'n1', 'typed');
    await settle();
    expect(page.store.getState().ui.canUndo).toBe(true);
    page.type('home', 'n1', 'typed more');
    await settle();
    expect(s.texts()).toEqual(['trip', 'typed more']);
  });
});

it('an older version arriving late, after this page’s save went over it, is ignored', async () => {
  const first = start();
  const store = createStore(null, (fn) => fn());
  let send: (d: RemoteDoc | null) => void = () => {};
  const other = { ...first, boards: { ...first.boards, home: withNote(first.boards.home, 'other', 'other') } };
  const remote: Remote = {
    watch: (fn) => ((send = fn), () => {}),
    write: async (_mine, combine) => ({ data: combine({ data: serializeWorkspace(other) })!, readAt: 2 }),
  };
  startSync(store, remote, { client: 'me', onReady: () => {}, onError: () => {} });
  send({ data: serializeWorkspace(first), client: 'x', at: 1 });
  store.addCard('note');
  const mine = Object.keys(store.workspace().boards.home.cards).find((x) => x !== 'n1')!;
  await settle();
  send({ data: serializeWorkspace(other), client: 'x', at: 2 });
  expect(Object.keys(store.workspace().boards.home.cards).sort()).toEqual([mine, 'n1', 'other'].sort());
});

describe('a save that got in just as the page closed, or whose answer was lost', () => {
  it('isn’t sent again over newer work when the app opens again, even from the offline copy', async () => {
    const s = server(start());
    const device = s.device();
    const phone = device.open();
    phone.type('home', 'n1', 'phone words');
    phone.close(); // sent on the way out; the answer comes after the page is gone
    const kept = new Map(Array.from({ length: device.storage.length }, (_, i) => device.storage.key(i)!).map((k) => [k, device.storage.getItem(k)!]));
    await settle();
    expect(s.texts()).toEqual(['phone words', 'trip']);
    kept.forEach((v, k) => device.storage.setItem(k, v)); // the page never heard, so its note of it stays
    const laptop = s.device().open();
    laptop.type('home', 'n1', 'newer laptop words');
    await settle();
    const again = device.open(false);
    again.goOnline();
    await settle(SYNC_RETRY_MS);
    expect(s.texts()).toEqual(['newer laptop words', 'trip']);
    expect(again.text('home', 'n1')).toBe('newer laptop words');
  });

  it('on an open page, the next try doesn’t undo what another device did since', async () => {
    const s = server(start());
    const phone = s.device().open();
    const laptop = s.device().open();
    s.loseNextAnswer();
    phone.type('home', 'n1', 'phone words');
    await settle();
    laptop.type('home', 'n1', 'laptop after');
    await settle(SYNC_RETRY_MS + SYNC_DELAY);
    expect(s.texts()).toEqual(['laptop after', 'trip']);
    expect(phone.text('home', 'n1')).toBe('laptop after');
  });
});

describe('changes left by another tab', () => {
  it('a tab still open keeps its own; once it has closed, this one sends them', async () => {
    const s = server(start());
    const storage = memory();
    const left = unsentStore(storage, 'u1', 'tab-a');
    const before = start();
    left.keep(5, before, { ...before, boards: { ...before.boards, home: withNote(before.boards.home, 'a', 'tab a') } });
    const page = s.device(storage).open(true, new Set(['tab-a']));
    await settle();
    expect(s.texts()).toEqual(['one', 'trip']);
    page.pickUp(new Set());
    await settle();
    expect(s.texts()).toEqual(['one', 'tab a', 'trip']);
    expect(storage.length && Array.from({ length: storage.length }, (_, i) => storage.key(i)).some((k) => k!.includes('own-unsent'))).toBeFalsy();
  });

  it('another account’s are never taken', async () => {
    const s = server(start());
    const storage = memory();
    const before = start();
    unsentStore(storage, 'u2', 'x').keep(5, before, { ...before, boards: { ...before.boards, home: withNote(before.boards.home, 'a', 'theirs') } });
    s.device(storage).open();
    await settle();
    expect(s.texts()).toEqual(['one', 'trip']);
  });

  it('damaged ones are skipped', async () => {
    const s = server(start());
    const storage = memory();
    storage.setItem('note-board:own-unsent:u1:a', '{oops');
    storage.setItem('note-board:own-unsent:u1:b', JSON.stringify({ client: 'b', n: 1, mine: 'nope' }));
    expect(s.device(storage).open().text('home', 'n1')).toBe('one');
  });
});

it('a version that waited for a drag when the account’s deleting began and failed doesn’t hold saving back', async () => {
  const store = createStore(null, (fn) => fn());
  const writes: string[] = [];
  let send: (d: RemoteDoc | null) => void = () => {};
  const remote: Remote = {
    watch: (fn) => ((send = fn), () => {}),
    write: async (mine) => void writes.push(mine.data),
  };
  startSync(store, remote, { client: 'me', onReady: () => {}, onError: () => {} });
  const first = start();
  send({ data: serializeWorkspace(first), client: 'x' });
  store.storeFor('home').setNoteText('n1', 'mine');
  store.startDrag('card', 'n1', 0, 0);
  send({ data: serializeWorkspace(first), client: 'y' });
  send({ data: serializeWorkspace(first), client: 'z', deleting: 'started' });
  store.cancelDrag();
  send({ data: serializeWorkspace(first), client: 'z' });
  await settle();
  expect(writes.at(-1)).toContain('mine');
});

/** One page with a remote the test answers by hand. */
function page(opts: Partial<Parameters<typeof startSync>[2]> = {}, storage: ReturnType<typeof memory> | null = null) {
  const store = createStore(storage, (fn) => fn());
  const states: SaveState[] = [];
  const saves: { data: string; also?: Record<string, number>; ok: (latest?: RemoteDoc) => string | null; fail: (code: string) => void }[] = [];
  let send: (d: RemoteDoc | null) => void = () => {};
  const remote: Remote = {
    watch: (fn) => ((send = fn), () => {}),
    write: (mine, combine) =>
      new Promise((done, no) =>
        saves.push({
          data: mine.data,
          also: mine.also,
          ok: (latest) => {
            const data = combine(latest ?? null);
            done({ data: data!, ...(latest?.at ? { readAt: latest.at } : {}) });
            return data;
          },
          fail: (code) => no(Object.assign(new Error(code), { code })),
        }),
      ),
  };
  const sync = startSync(store, remote, { client: 'me', onReady: () => {}, onError: () => {}, onSaveState: (x) => states.push(x), ...opts });
  return { store, states, saves, sync, send: (d: RemoteDoc | null) => send(d) };
}
const online = (ws: Workspace, more: Partial<RemoteDoc> = {}): RemoteDoc => ({ data: serializeWorkspace(ws), client: 'other', ...more });
const noteOf = (ws: Workspace, id: string) => (ws.boards.home.cards[id] as NoteCard | undefined)?.text;

describe('review findings', () => {
  it('a save that got in is remembered however many tries fail after it', async () => {
    const s = server(start());
    const phone = s.device().open();
    s.loseNextAnswer();
    phone.type('home', 'n1', 'phone words');
    await settle();
    phone.goOffline();
    const laptop = s.device().open();
    laptop.type('home', 'n1', 'newer laptop words');
    for (let i = 0; i < 30; i++) {
      phone.type('home', 'n1', `phone words${i % 2 ? '' : '.'}`);
      await settle(SYNC_RETRY_MS);
    }
    phone.type('home', 'n1', 'phone words');
    phone.goOnline();
    await settle(SYNC_RETRY_MS);
    expect(s.texts()).toEqual(['newer laptop words', 'trip']);
  });

  it('a board another device just made, first seen while saving, is never taken for a shared one', async () => {
    const store = createStore(null, (fn) => fn());
    const first = start();
    const added: Workspace = { ...first, boards: { ...first.boards, fresh: withNote({ ...createBoard(), name: 'Fresh' }, 'f', 'fresh') } };
    let send: (d: RemoteDoc | null) => void = () => {};
    const out: string[] = [];
    const guard = ownBoardsGuard(store, {
      watch: (fn) => ((send = fn), () => {}),
      write: async (_mine, combine) => {
        const data = combine(online(added))!;
        out.push(data);
        return { data };
      },
    }, () => false, new Set());
    startSync(store, guard.remote, { client: 'me', onReady: () => {}, onError: () => {}, isShared: guard.isShared });
    send(online(first));
    store.storeFor('home').setNoteText('n1', 'edited');
    await settle();
    expect(Object.keys(readWorkspace(out[0])!.ws.boards).sort()).toEqual(['fresh', 'home', 'trip']);
    expect(store.workspace().boards.fresh).toBeDefined();
  });

  it('signing out and in on the same page shows this page’s own last save when the offline copy is older', async () => {
    const first = start();
    const a = page();
    a.send(online(first, { at: 1 }));
    a.store.storeFor('home').setNoteText('n1', 'last words');
    await settle();
    const data = a.saves[0].ok(online(first, { at: 1 }))!;
    await settle();
    a.sync.stop();
    const b = page();
    b.send(online(first, { at: 1, cached: true }));
    b.send({ data, client: 'me', saves: { me: 1 }, at: 2 });
    expect(noteOf(b.store.workspace(), 'n1')).toBe('last words');
  });

  it('a card added, on its way online, then deleted just before the page closes doesn’t come back', async () => {
    const s = server(start());
    const device = s.device();
    const first = device.open();
    let answer = () => {};
    s.holdSaves(new Promise<void>((done) => (answer = done)));
    const x = first.add('home', 'brief');
    await settle();
    first.remove(x);
    first.add('home', 'kept');
    first.close();
    const left = new Map(Array.from({ length: device.storage.length }, (_, i) => device.storage.key(i)!).map((k) => [k, device.storage.getItem(k)!]));
    s.holdSaves(null);
    answer();
    await settle();
    left.forEach((v, k) => device.storage.setItem(k, v));
    expect(s.texts()).toEqual(['brief', 'one', 'trip']);
    device.open();
    await settle();
    expect(s.texts()).toEqual(['kept', 'one', 'trip']);
  });

  it('and neither when that leaves the boards as they were before', async () => {
    const s = server(start());
    const device = s.device();
    const first = device.open();
    let answer = () => {};
    s.holdSaves(new Promise<void>((done) => (answer = done)));
    const x = first.add('home', 'brief');
    await settle();
    first.remove(x);
    first.close();
    const left = new Map(Array.from({ length: device.storage.length }, (_, i) => device.storage.key(i)!).map((k) => [k, device.storage.getItem(k)!]));
    s.holdSaves(null);
    answer();
    await settle();
    left.forEach((v, k) => device.storage.setItem(k, v));
    device.open();
    await settle();
    expect(s.texts()).toEqual(['one', 'trip']);
  });

  it('with no room on the device to keep them, says unsent changes are only on this page', async () => {
    const p = page({ unsent: { left: () => [], keep: () => false, sent: () => {}, drop: () => {} } });
    p.send(online(start()));
    p.store.storeFor('home').setNoteText('n1', 'x');
    await settle();
    p.saves[0].fail('unavailable');
    await settle(0);
    expect(p.states.at(-1)).toBe('failed');
    await settle(SYNC_RETRY_MS); // tried again by itself all the same
    p.saves[1].ok(online(start()));
    await settle();
    expect(p.states.at(-1)).toBe('saved');
  });

  it('a board made while the shares are loading is kept when another device saves as they come', async () => {
    const shared = new Set<string>();
    const p = page({ isShared: (id) => shared.has(id) });
    const first = start();
    p.send(online(first));
    shared.add('maybe'); // not known yet
    p.store.replaceBoards({ maybe: { ...createBoard(), name: 'Maybe' } });
    shared.delete('maybe');
    p.sync.sharedChanged();
    p.send(online({ ...first, boards: { ...first.boards, home: { ...first.boards.home, name: 'From phone' } } }));
    expect(p.store.workspace().boards.maybe).toBeDefined();
    expect(p.store.workspace().boards.home.name).toBe('From phone');
    await settle();
    expect(p.saves.at(-1)!.data).toContain('Maybe');
  });

  it('changes of a tab that closed while this one was saving are taken once it is done', async () => {
    const storage = memory();
    const first = start();
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(first));
    p.store.storeFor('home').setNoteText('n1', 'mine');
    await settle();
    unsentStore(storage, 'u1', 'tab-a').keep(1, first, { ...first, boards: { ...first.boards, home: withNote(first.boards.home, 'a', 'tab a') } });
    p.sync.pickUp(new Set());
    expect(noteOf(p.store.workspace(), 'a')).toBeUndefined();
    p.saves[0].ok(online(first));
    await settle();
    expect(noteOf(p.store.workspace(), 'a')).toBe('tab a');
    expect(p.saves.at(-1)!.data).toContain('tab a');
  });

  it('boards over the limit are not sent again just because another device saved', async () => {
    const p = page();
    const first = start();
    p.send(online(first));
    p.store.renameBoard('x'.repeat(ONLINE_LIMIT + 1));
    await settle();
    p.saves[0].fail('invalid-argument');
    await settle();
    p.send(online({ ...first, boards: { ...first.boards, trip: { ...first.boards.trip, name: 'Renamed there' } } }));
    await settle(SYNC_DELAY * 4);
    expect(p.store.workspace().boards.trip.name).toBe('Renamed there');
    expect(p.saves).toHaveLength(1);
    expect(p.states.at(-1)).toBe('failed');
  });

  it('unsent boards refused as too big: one deleted to make room doesn’t come back', async () => {
    const first = start();
    const big = { ...createBoard(), name: 'x'.repeat(ONLINE_LIMIT) };
    const p = page();
    p.send(online({ ...first, boards: { ...first.boards, huge: big } }, { pending: true, cached: true }));
    expect(p.states.at(-1)).toBe('failed');
    p.send(online(first)); // refused: the server's own copy again
    expect(p.store.workspace().boards.huge).toBeDefined();
    p.store.deleteBoard('trip');
    p.store.deleteBoard('huge');
    p.store.deleteTrashedBoard('huge');
    await settle();
    const ws = readWorkspace(p.saves.at(-1)!.ok(online(first))!)!.ws;
    expect(Object.keys(ws.boards)).toEqual(['home']);
  });

  it('changes taken from a closed tab that had got in are not sent again, even if this tab closes too', async () => {
    const s = server(start());
    const device = s.device();
    const b = device.open();
    const before = start();
    b.goOffline();
    unsentStore(device.storage, 'u1', 'tab-a').keep(1, before, { ...before, boards: { ...before.boards, home: setNote(before.boards.home, 'n1', 'A') } });
    s.put({ ...before, boards: { ...before.boards, home: setNote(before.boards.home, 'n1', 'L') } }, { laptop: 2, 'tab-a': 1 });
    b.pickUp(new Set());
    b.add('home', 'tab b');
    await settle();
    b.close();
    device.open();
    await settle(SYNC_RETRY_MS);
    expect(s.texts()).toEqual(['L', 'tab b', 'trip']);
  });
});

describe('second review findings', () => {
  const withHome = (ws: Workspace, fn: (b: Board) => Board): Workspace => ({ ...ws, boards: { ...ws.boards, home: fn(ws.boards.home) } });
  const kept = (storage: ReturnType<typeof memory>) => Array.from({ length: storage.length }, (_, i) => storage.key(i)!).filter((k) => k.includes('own-unsent'));

  it('a save that is never answered is given up after a while and tried again; its late start then saves nothing', async () => {
    const p = page();
    const first = start();
    p.send(online(first));
    p.store.storeFor('home').setNoteText('n1', 'mine');
    await settle();
    await settle(SAVE_WAIT_MS + SYNC_RETRY_MS);
    expect(p.saves).toHaveLength(2);
    expect(p.saves[0].ok(online(first))).toBeNull();
    p.saves[1].ok(online(first));
    await settle();
    expect(p.states.at(-1)).toBe('saved');
  });

  it('changes of a closed page that add nothing new are forgotten', async () => {
    const storage = memory();
    const first = start();
    const same = withHome(first, (b) => setNote(b, 'n1', 'same'));
    unsentStore(storage, 'u1', 'old').keep(1, first, same);
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(same));
    await settle();
    expect(p.states.at(-1)).toBe('saved');
    expect(kept(storage)).toEqual([]);
  });

  it('a save says which closed pages’ changes it carries', async () => {
    const storage = memory();
    const first = start();
    unsentStore(storage, 'u1', 'old').keep(7, first, withHome(first, (b) => setNote(b, 'n1', 'x')));
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(first));
    await settle();
    expect(p.saves[0].also).toEqual({ old: 7 });
  });

  it('something typed and undone while a save is on its way isn’t kept for the next open', async () => {
    const storage = memory();
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(start()));
    p.store.storeFor('home').setNoteText('n1', 'A');
    await settle();
    p.store.storeFor('home').setNoteText('n1', 'AB');
    await settle();
    p.store.storeFor('home').setNoteText('n1', 'A');
    await settle();
    expect(storage.getItem(kept(storage)[0])).not.toContain('AB');
    p.saves[0].ok(online(start()));
    await settle();
    expect(kept(storage)).toEqual([]);
  });

  it('over a single board from an old app, an edit to another board is really saved', async () => {
    const p = page();
    const first = start();
    p.send(online(first));
    p.store.storeFor('trip').setNoteText('t1', 'edited trip');
    await settle();
    const out = p.saves[0].ok({ data: serializeBoard({ ...first.boards.home, name: 'Old app' }), client: 'old' })!;
    const ws = readWorkspace(out)!.ws;
    expect((ws.boards.trip.cards.t1 as NoteCard).text).toBe('edited trip');
    expect(ws.boards.home.name).toBe('Old app');
  });

  it('stopping (signing out) keeps what was just typed for next time', async () => {
    const storage = memory();
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(start()));
    p.store.storeFor('home').setNoteText('n1', 'last');
    p.sync.stop();
    expect(unsentStore(storage, 'u1', 'x').left().map((u) => noteOf(u.mine, 'n1'))).toEqual(['last']);
  });

  it('boards made offline and left by a closed page are the person’s own, though the shares aren’t known yet', async () => {
    const storage = memory();
    const first = start();
    unsentStore(storage, 'u1', 'old').keep(1, first, { ...first, boards: { ...first.boards, x: withNote({ ...createBoard(), name: 'X' }, 'x1', 'x') } });
    const store = createStore(null, (fn) => fn());
    let send: (d: RemoteDoc | null) => void = () => {};
    const out: string[] = [];
    const guard = ownBoardsGuard(store, { watch: (fn) => ((send = fn), () => {}), write: async (_m, combine) => (out.push(combine(online(first))!), { data: out.at(-1)! }) }, () => false, new Set());
    startSync(store, guard.remote, { client: 'me', onReady: () => {}, onError: () => {}, isShared: guard.isShared, unsent: unsentStore(storage, 'u1', 'me'), onOwn: guard.own });
    send(online(first));
    await settle();
    expect(Object.keys(readWorkspace(out[0])!.ws.boards)).toContain('x');
  });

  it('a board made with nothing online yet is kept whole for the next open', async () => {
    const storage = memory();
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(null);
    p.saves[0].fail('unavailable');
    const id = p.store.newBoard();
    p.store.renameBoard('Trip');
    await settle();
    expect(unsentStore(storage, 'u1', 'x').left()[0].mine.boards[id].name).toBe('Trip');
  });

  it('what a closed page’s landed save held isn’t counted as a change here', async () => {
    const storage = memory();
    const first = start();
    const a1 = withHome(first, (b) => setNote(b, 'n1', 'A1'));
    unsentStore(storage, 'u1', 'old').keep(2, first, withHome(a1, (b) => withNote(b, 'n3', 'A2')), [{ n: 1, ws: a1 }]);
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    const saves = { laptop: 1, old: 1 };
    p.send(online(withHome(first, (b) => setNote(b, 'n1', 'L2')), { saves }));
    await settle();
    const ws = readWorkspace(p.saves[0].ok(online(withHome(first, (b) => setNote(b, 'n1', 'L3')), { saves: { laptop: 2, old: 1 } }))!)!.ws;
    expect([noteOf(ws, 'n1'), noteOf(ws, 'n3')]).toEqual(['L3', 'A2']);
  });

  it('opened offline with unsent boards over the limit, it says so straight away (job 94)', async () => {
    const storage = memory();
    const first = start();
    unsentStore(storage, 'u1', 'old').keep(1, first, withHome(first, (b) => ({ ...b, name: 'x'.repeat(ONLINE_LIMIT + 1) })));
    const p = page({ unsent: unsentStore(storage, 'u1', 'me') });
    p.send(online(first, { cached: true }));
    expect(p.states.at(-1)).toBe('failed');
    expect(p.sync.tooBig()).toBe(true);
  });
});

describe('third review findings', () => {
  it('a change undone after the answer to its save was lost doesn’t come back when the page is closed first', async () => {
    const s = server(start());
    const device = s.device();
    const phone = device.open();
    s.loseNextAnswer();
    const x = phone.add('home', 'brief');
    await settle();
    expect(s.texts()).toEqual(['brief', 'one', 'trip']);
    phone.goOffline();
    phone.remove(x);
    phone.shut();
    await settle(0);
    const again = device.open();
    await settle();
    expect(s.texts()).toEqual(['one', 'trip']);
    expect(again.texts('home')).toEqual(['one']);
  });

  /** Save 1 ("first") never gets in, save 2 ("second", with a card) does but its answer is lost, and the phone goes back to "first". */
  async function backToFirst() {
    const s = server(start());
    const device = s.device();
    const phone = device.open();
    phone.goOffline();
    phone.type('home', 'n1', 'first');
    await settle();
    phone.type('home', 'n1', 'second');
    const x = phone.add('home', 'extra');
    s.loseNextAnswer();
    phone.goOnline();
    await settle();
    expect(s.texts()).toEqual(['extra', 'second', 'trip']);
    phone.goOffline();
    phone.type('home', 'n1', 'first');
    phone.remove(x);
    return { s, device, phone };
  }

  it('going back to an earlier edit after a later one got in unanswered is kept when the page closes', async () => {
    const { s, device, phone } = await backToFirst();
    phone.shut();
    await settle(0);
    device.open();
    await settle();
    expect(s.texts()).toEqual(['first', 'trip']);
  });

  it('and when it was tried again in vain first', async () => {
    const { s, device, phone } = await backToFirst();
    await settle(SYNC_RETRY_MS);
    phone.shut();
    await settle(0);
    device.open();
    await settle();
    expect(s.texts()).toEqual(['first', 'trip']);
  });

  for (const [what, extra] of [['', []], [', with something new', ['new']]] as const)
    it(`going back to the first of three unanswered saves, the middle one in, is kept when the page closes${what}`, async () => {
      const s = server(start());
      const device = s.device();
      const phone = device.open();
      phone.goOffline();
      phone.type('home', 'n1', 'first');
      await settle();
      phone.type('home', 'n1', 'second');
      s.loseNextAnswer();
      phone.goOnline();
      await settle();
      expect(s.texts()).toEqual(['second', 'trip']);
      phone.goOffline();
      phone.type('home', 'n1', 'third');
      await settle();
      phone.type('home', 'n1', 'first');
      extra.forEach((text) => phone.add('home', text));
      phone.shut();
      await settle(0);
      device.open();
      await settle();
      expect(s.texts()).toEqual(['first', ...extra, 'trip']);
    });

  it('going back to an earlier edit that did get in never goes over newer work', async () => {
    const s = server(start());
    const device = s.device();
    const phone = device.open();
    s.loseNextAnswer();
    phone.type('home', 'n1', 'first');
    await settle();
    phone.goOffline();
    const laptop = s.device().open();
    laptop.type('home', 'n1', 'newer laptop words');
    await settle();
    phone.type('home', 'n1', 'second');
    await settle();
    phone.type('home', 'n1', 'first');
    phone.shut();
    await settle(0);
    device.open();
    await settle();
    expect(s.texts()).toEqual(['newer laptop words', 'trip']);
  });
});

describe('a board made here before it is known which boards are shared (Gemini review, 2026-12-29)', () => {
  /** A page whose shares aren't known yet unless `known`; `kept`: boards of a share kept on this device. */
  function page(storage: ReturnType<typeof memory>, client: string, { raw = null as string | null, known = false, kept = new Set<string>(), shared = new Set<string>(), online = false } = {}) {
    const store = createStore(null, (fn) => fn());
    if (raw) store.replaceWorkspace(readWorkspace(raw)!.ws);
    let send: (d: RemoteDoc | null) => void = () => {};
    let doc: RemoteDoc | null = null;
    const out: Workspace[] = [];
    const remote: Remote = {
      watch: (fn) => ((send = fn), () => {}),
      write: async (_mine, combine) => {
        if (!online) throw { code: 'unavailable' };
        const data = combine(doc)!;
        out.push(readWorkspace(data)!.ws);
        return { data };
      },
    };
    const guard = ownBoardsGuard(store, remote, (id) => shared.has(id), kept);
    if (known) guard.known();
    const sync = startSync(store, guard.remote, { client, isShared: guard.isShared, unsent: unsentStore(storage, 'u', client), openPages: new Set([client]), onOwn: guard.own, onReady: () => {}, onError: () => {} });
    return { store, sync, out, arrive: (d: RemoteDoc) => ((doc = d), send(d)), know: () => (guard.known(), sync.sharedChanged()) };
  }
  const copy = (cached = false): RemoteDoc => ({ data: serializeWorkspace(start()), client: 'other', at: 1, ...(cached ? { cached: true as const } : {}) });

  it('is kept when the page closes offline, and is there when the app opens again', async () => {
    const storage = memory();
    const a = page(storage, 'a');
    a.arrive(copy(true));
    const id = a.store.newBoard();
    a.store.renameBoard('Made offline');
    await settle(SYNC_DELAY * 2);
    a.sync.stop();
    const b = page(storage, 'b', { raw: serializeWorkspace(a.store.workspace()), known: true, online: true });
    b.arrive(copy());
    await settle(SYNC_DELAY * 2);
    expect(b.store.workspace().boards[id]?.name).toBe('Made offline');
    expect(b.out.at(-1)?.boards[id]?.name).toBe('Made offline');
  });

  it('is kept with its card when it is made inside one of their own boards', async () => {
    const storage = memory();
    const a = page(storage, 'a');
    a.arrive(copy(true));
    const id = a.store.addBoardCard();
    a.store.openBoard(id);
    a.store.renameBoard('Inside');
    await settle(SYNC_DELAY * 2);
    a.sync.stop();
    const b = page(storage, 'b', { raw: serializeWorkspace(a.store.workspace()), known: true, online: true });
    b.arrive(copy());
    await settle(SYNC_DELAY * 2);
    const boards = b.store.workspace().boards;
    expect(boards[id]?.name).toBe('Inside');
    expect(Object.values(boards).some((x) => Object.values(x.cards).some((c) => c.kind === 'board' && c.boardId === id))).toBe(true);
  });

  it('made inside a board that came with a share, it isn’t sent as the person’s own, nor is one inside it', async () => {
    const first = start();
    const team = withNote({ ...createBoard(), name: 'Team' }, 's1', 'shared');
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), online: true });
    a.arrive(copy());
    a.store.openBoard('team');
    const inside = a.store.addBoardCard();
    a.store.openBoard(inside);
    a.store.renameBoard('Part of the share');
    const deeper = a.store.addBoardCard();
    a.store.openBoard(deeper);
    a.store.renameBoard('Deeper');
    a.store.storeFor('home').setNoteText('n1', 'mine');
    await settle(SYNC_DELAY * 2);
    expect(a.out.length).toBeGreaterThan(0);
    for (const ws of a.out) expect(Object.keys(ws.boards).sort()).toEqual(['home', 'trip']);
  });

  it('made inside one of their own boards, it stays theirs when a card for it is also put on a board that came with a share', async () => {
    const first = start();
    const team = withNote({ ...createBoard(), name: 'Team' }, 's1', 'shared');
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), online: true });
    a.arrive(copy());
    const id = a.store.addBoardCard();
    expect(a.store.copySelection()).toBe(true);
    a.store.openBoard('team');
    expect(a.store.paste()).toBe(true);
    a.store.openBoard(id);
    a.store.renameBoard('Mine');
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards[id]?.name).toBe('Mine');
    expect(a.out.at(-1)?.boards.team).toBeUndefined();
  });

  it('made inside one of their own boards that a shared board has a card for, it is theirs', async () => {
    const first = start();
    const team = addCard({ ...createBoard(), name: 'Team' }, createBoardCard('trip', 'link'), { type: 'loose', x: 0, y: 0 });
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), online: true });
    a.arrive(copy());
    a.store.openBoard('trip');
    const id = a.store.addBoardCard();
    a.store.openBoard(id);
    a.store.renameBoard('Inside my trip');
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards[id]?.name).toBe('Inside my trip');
  });

  it('made two boards deep in their own boards, it stays theirs when the board above it also has a card on a shared board', async () => {
    const first = start();
    const team = withNote({ ...createBoard(), name: 'Team' }, 's1', 'shared');
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), online: true });
    a.arrive(copy());
    const parent = a.store.addBoardCard();
    expect(a.store.copySelection()).toBe(true);
    a.store.openBoard(parent);
    a.store.renameBoard('Parent');
    const child = a.store.addBoardCard();
    a.store.openBoard('team');
    expect(a.store.paste()).toBe(true);
    a.store.openBoard(child);
    a.store.renameBoard('Child');
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards[parent]?.name).toBe('Parent');
    expect(a.out.at(-1)?.boards[child]?.name).toBe('Child');
    expect(a.out.at(-1)?.boards.team).toBeUndefined();
  });

  it('a board brought back by a backup of every board is kept too when the page closes offline', async () => {
    const storage = memory();
    const first = start();
    const a = page(storage, 'a');
    a.arrive(copy(true));
    expect(a.store.restoreBackup(serializeWorkspace({ ...first, boards: { ...first.boards, old: { ...createBoard(), name: 'From the backup' } } }))).toEqual([]);
    await settle(SYNC_DELAY * 2);
    a.sync.stop();
    const b = page(storage, 'b', { raw: serializeWorkspace(a.store.workspace()), known: true, online: true });
    b.arrive(copy());
    await settle(SYNC_DELAY * 2);
    expect(b.store.workspace().boards.old?.name).toBe('From the backup');
    expect(b.out.at(-1)?.boards.old?.name).toBe('From the backup');
  });

  it('a board brought back by a backup is theirs, also when a shared board has a card for it', async () => {
    const first = start();
    const team = addCard({ ...createBoard(), name: 'Team' }, createBoardCard('old', 'link'), { type: 'loose', x: 0, y: 0 });
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), online: true });
    a.arrive(copy());
    a.store.restoreBackup(serializeWorkspace({ ...first, boards: { ...first.boards, team, old: { ...createBoard(), name: 'From the backup' } } }));
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards.old?.name).toBe('From the backup');
    expect(a.out.at(-1)?.boards.team).toBeUndefined();
  });

  it('made inside a board that came with a share, it isn’t sent as the person’s own when another shared board has a card for it too', async () => {
    const first = start();
    const team = withNote({ ...createBoard(), name: 'Team' }, 's1', 'shared');
    const a = page(memory(), 'a', { raw: serializeWorkspace({ ...first, boards: { ...first.boards, team } }), kept: new Set(['team']), shared: new Set(['design']), online: true });
    a.arrive(copy());
    a.store.replaceBoards({ design: withNote({ ...createBoard(), name: 'Design' }, 'd1', 'shared too') });
    a.store.openBoard('team');
    const inside = a.store.addBoardCard();
    expect(a.store.copySelection()).toBe(true);
    a.store.openBoard('design');
    expect(a.store.paste()).toBe(true);
    a.store.openBoard(inside);
    a.store.renameBoard('Part of the share');
    a.store.storeFor('home').setNoteText('n1', 'mine');
    await settle(SYNC_DELAY * 2);
    expect(a.out.length).toBeGreaterThan(0);
    for (const ws of a.out) expect(Object.keys(ws.boards).sort()).toEqual(['home', 'trip']);
  });

  it('a board that arrives with a share meanwhile isn’t taken for one made here', async () => {
    const a = page(memory(), 'a', { online: true });
    a.arrive(copy());
    a.store.replaceBoards({ theirs: withNote({ ...createBoard(), name: 'Theirs' }, 'x1', 'theirs') });
    a.store.storeFor('home').setNoteText('n1', 'mine');
    await settle(SYNC_DELAY * 2);
    expect(a.out.length).toBeGreaterThan(0);
    for (const ws of a.out) expect(ws.boards.theirs).toBeUndefined();
  });

  it('goes online straight away on a slow connection, before the shares are known', async () => {
    const a = page(memory(), 'a', { online: true });
    a.arrive(copy());
    const id = a.store.newBoard();
    a.store.renameBoard('Quick');
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards[id]?.name).toBe('Quick');
    a.know();
    await settle(SYNC_DELAY * 2);
    expect(a.out.at(-1)?.boards[id]?.name).toBe('Quick');
  });
});
