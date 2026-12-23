import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCard, createBoard } from '../model/board';
import { createCard } from '../model/cards';
import type { Board, NoteCard } from '../model/types';
import { readWorkspace, serializeWorkspace, type Workspace } from '../model/workspace';
import { unsentStore } from './ownUnsent';
import { createStore } from './store';
import { startSync, SYNC_DELAY, SYNC_RETRY_MS, type Remote, type RemoteDoc } from './sync';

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
              doc = { data, client: mine.client, at: ++at, saves: { ...doc.saves, [mine.client]: mine.save } };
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
