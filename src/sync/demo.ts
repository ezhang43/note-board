import type { StorageLike } from '../model/persist';
import { serverBackend, type CollabServer, type Person } from '../store/collab';
import type { PublicPageBackend, PublicPageReader, PublishedEntry } from '../store/publicPage';

// Demo people for trying editing together locally (`npm run dev`, then ?demo-user=Alice in one
// window and ?demo-user=Bob in another). Each demo person keeps their own boards on this device,
// and shared boards go through the pretend server in the dev server (src/sync/devServer.ts).

/** The demo person this page is for, if any (only when running locally). */
export function demoUser(): Person | null {
  if (!import.meta.env.DEV || typeof location === 'undefined') return null;
  const name = new URLSearchParams(location.search).get('demo-user')?.trim();
  if (!name || !/^[\p{L}\p{N} _-]{1,40}$/u.test(name)) return null;
  return { uid: `demo-${name.toLowerCase()}`, name, photo: null };
}

/** The device's storage, kept apart for each demo person. */
export function demoStorage(storage: Storage, person: Person): StorageLike & { removeItem(key: string): void } {
  const key = (k: string) => `${person.uid}:${k}`;
  return { getItem: (k) => storage.getItem(key(k)), setItem: (k, v) => storage.setItem(key(k), v), removeItem: (k: string) => storage.removeItem(key(k)) };
}

class CallError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Talks to the pretend server in the dev server. */
function demoBackend(person: Person) {
  const base = `${import.meta.env.BASE_URL}__collab`;
  async function call(method: string, ...args: unknown[]) {
    const res = await fetch(`${base}/call`, { method: 'POST', body: JSON.stringify({ who: person, method, args }) });
    const body = (await res.json()) as { ok?: unknown; error?: { code: string; message: string } };
    if (body.error) throw new CallError(body.error.code, body.error.message);
    return body.ok;
  }
  function watch(what: string, id: string, onChange: (value: never) => void, onError: (e: unknown) => void) {
    const q = new URLSearchParams({ who: JSON.stringify(person), what, id });
    const events = new EventSource(`${base}/watch?${q}`);
    events.onmessage = (e) => {
      const msg = JSON.parse(e.data) as { value?: never; error?: { code: string } };
      if (msg.error) onError(new CallError(msg.error.code, 'refused'));
      else onChange(msg.value as never);
    };
    return () => events.close();
  }
  /**
   * A shared board's people and comments come down one stream (job 161, PR 4): a browser opens at
   * most six connections to the dev server at once, and with a stream each, two shared boards used
   * them all, so saves waited.
   */
  type Part = 'people' | 'comments';
  interface Stream {
    last: Partial<Record<Part, never>>;
    fns: Set<{ part: Part; onChange: (v: never) => void; onError: (e: unknown) => void }>;
    stop: () => void;
  }
  const both = new Map<string, Stream>();
  function watchBoth(id: string, part: Part, onChange: (v: never) => void, onError: (e: unknown) => void) {
    let s = both.get(id);
    if (!s) {
      const made: Stream = { last: {}, fns: new Set(), stop: () => {} };
      made.stop = watch(
        'people',
        id,
        (msg: { part: Part; value: never }) => {
          made.last[msg.part] = msg.value;
          made.fns.forEach((f) => f.part === msg.part && f.onChange(msg.value));
        },
        (e) => made.fns.forEach((f) => f.onError(e)),
      );
      both.set(id, made);
      s = made;
    }
    const me = { part, onChange, onError };
    s.fns.add(me);
    if (s.last[part] !== undefined) onChange(s.last[part]!);
    const held = s;
    return () => {
      held.fns.delete(me);
      if (held.fns.size) return;
      held.stop();
      both.delete(id);
    };
  }
  const server: CollabServer = {
    watchMyShares: (_who, onChange, onError) => watch('shares', '', onChange, onError),
    watchShare: (_who, id, onChange, onError) => watch('share', id, onChange, onError),
    watchPeople: (_who, id, onChange, onError) => watchBoth(id, 'people', onChange, onError),
    read: (_who, id) => call('read', id) as Promise<{ data: string; rev: number }>,
    write: (_who, id, data, client, rev) => call('write', id, data, client, rev) as Promise<boolean>,
    createShare: async (_who, ...args) => void (await call('createShare', ...args)),
    join: async (_who, ...args) => (await call('join', ...args)) === true,
    leave: async (_who, ...args) => void (await call('leave', ...args)),
    removePerson: async (_who, ...args) => void (await call('removePerson', ...args)),
    makeLink: async (_who, ...args) => void (await call('makeLink', ...args)),
    linksOff: async (_who, ...args) => void (await call('linksOff', ...args)),
    setRole: async (_who, ...args) => void (await call('setRole', ...args)),
    deleteShare: async (_who, ...args) => void (await call('deleteShare', ...args)),
    watchComments: (_who, id, onChange, onError) => watchBoth(id, 'comments', onChange, onError),
    addComment: async (_who, ...args) => void (await call('addComment', ...args)),
    resolveComment: async (_who, ...args) => void (await call('resolveComment', ...args)),
    deleteComment: async (_who, ...args) => void (await call('deleteComment', ...args)),
    deleteMyComments: async (_who, ...args) => void (await call('deleteMyComments', ...args)),
  };
  return serverBackend(server, person);
}

/** Talks to the pretend public-page server in `npm run dev` (for a demo owner). */
function demoPublicBackend(person: Person): PublicPageBackend {
  const base = `${import.meta.env.BASE_URL}__collab`;
  async function call(method: string, ...args: unknown[]) {
    const res = await fetch(`${base}/public-call`, { method: 'POST', body: JSON.stringify({ who: person, method, args }) });
    const body = (await res.json()) as { ok?: unknown; error?: { code: string; message: string } };
    if (body.error) throw new CallError(body.error.code, body.error.message);
    return body.ok;
  }
  return {
    watchMyPublished(onChange, onError) {
      const q = new URLSearchParams({ who: JSON.stringify(person) });
      const events = new EventSource(`${base}/public-watch?${q}`);
      events.onmessage = (e) => {
        const msg = JSON.parse(e.data) as { value?: PublishedEntry[]; error?: { code: string } };
        if (msg.error) onError(new CallError(msg.error.code, 'refused'));
        else if (msg.value) onChange(msg.value);
      };
      return () => events.close();
    },
    publish: async (boardId, pid, data) => void (await call('publish', boardId, pid, data)),
    updatePublished: async (pid, data) => void (await call('updatePublished', pid, data)),
    unpublish: async (boardId, pid) => void (await call('unpublish', boardId, pid)),
  };
}

/** Signed-out reader talking to the pretend public-page server in `npm run dev`. */
export function devPublicReader(): PublicPageReader {
  // Always relative to the app root (`/` in dev, `/note-board/` in build/preview), even from `/p/`.
  const base = `${import.meta.env.BASE_URL}__collab`;
  return {
    watchPublic(pid, onChange, onError) {
      const q = new URLSearchParams({ pid });
      const events = new EventSource(`${base}/public-read?${q}`);
      events.onmessage = (e) => {
        const msg = JSON.parse(e.data) as { value?: { data: string } | null; error?: { code: string } };
        if (msg.error) {
          events.close();
          onError(new CallError(msg.error.code, 'refused'));
        } else {
          onChange(msg.value ?? null);
        }
      };
      events.onerror = () => {
        // EventSource retries on transient drop; if closed, nothing more.
      };
      return () => events.close();
    },
  };
}

/** Starts editing together for a demo person (local runs only). */
export async function startDemo(person: Person) {
  const [{ appStore }, { startSharing }, { startPublishing }, { collab, joinFromAddress }, { flushWhenHidden }, { activeVersionStore }, { deleteAccountData }, { account, finishDeletion }, { feedback }] = await Promise.all([
    import('../store/appStore'),
    import('../store/sharing'),
    import('../store/publicPage'),
    import('./collabSession'),
    import('./pageHide'),
    import('../store/versions'),
    import('../store/account'),
    import('./account'),
    import('./feedback'),
  ]);
  // Send feedback, as on the published site (job #69): the dev server takes the note and drops it.
  feedback.setSender(async (text) => {
    const res = await fetch(`${import.meta.env.BASE_URL}__collab/feedback`, { method: 'POST', body: JSON.stringify({ text, uid: person.uid }) });
    if (!res.ok) throw new Error('Not sent');
  });
  const backend = demoBackend(person);
  const pubBackend = demoPublicBackend(person);
  const start = () => {
    const next = startSharing(appStore, backend, {
      client: crypto.randomUUID(),
      storage: demoStorage(localStorage, person),
      onNotice: collab.setNotice,
      onReady: () => joinFromAddress(appStore, next),
      versions: activeVersionStore,
    });
    const nextPub = startPublishing(appStore, pubBackend);
    collab.set(next, person);
    collab.setPublishing(nextPub);
    return { sharing: next, publishing: nextPub };
  };
  let active = start();
  flushWhenHidden(document, window, () => {
    active.sharing.flush();
    active.publishing.flush();
  });
  window.addEventListener('online', () => active.sharing.retry());
  // Delete account, as on the published site (job #63): a demo person's own boards are only on
  // this device, so online there are just their shares and published pages.
  account.setRemover(async () => {
    const shares = appStore.getState().ui.shares.map((s) => ({ id: s.id, owner: s.ownerUid }));
    const pubEntries = Object.entries(appStore.getState().ui.published);
    active.sharing.flush();
    active.publishing.flush();
    active.sharing.stop();
    active.publishing.stop();
    let done: { shareIds: string[] };
    try {
      done = await deleteAccountData(person.uid, {
        myShares: async () => shares,
        deleteShare: backend.deleteShare,
        leave: async (id) => (await backend.deleteMyComments(id), await backend.leave(id)),
        markDeleting: async () => {},
        unmarkDeleting: () => {},
        deleteOwnData: async () => {
          for (const [boardId, pid] of pubEntries) await pubBackend.unpublish(boardId, pid).catch(() => {});
        },
        markDeleted: async () => {},
        deleteUser: async () => {},
      });
    } catch (e) {
      active = start();
      throw e;
    }
    finishDeletion(appStore, localStorage, person.uid, done.shareIds, `${person.uid}:`);
  });
}
