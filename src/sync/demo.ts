import type { StorageLike } from '../model/persist';
import { fromLink, trialKept } from '../model/trialKey';
import { serverBackend, type CollabServer, type Person } from '../store/collab';
import type { PublicPageBackend, PublicPageDoc, PublicPageReader } from '../store/publicServer';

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

/** Talks to the pretend server in the dev server (shares + published lists share one SSE stream to stay under Chrome's 6-connection cap). */
function demoBackends(person: Person): { collab: ReturnType<typeof serverBackend>; pub: PublicPageBackend } {
  const base = `${import.meta.env.BASE_URL}__collab`;
  async function call(endpoint: string, method: string, ...args: unknown[]) {
    const res = await fetch(`${base}/${endpoint}`, { method: 'POST', body: JSON.stringify({ who: person, method, args }) });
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
   * Multiplexes two feeds onto one SSE stream so a browser's 6-connection-per-origin cap isn't
   * exhausted when two shared boards are open at once (job 161 PR 4, job 378).
   */
  function createMux<P extends string>(what: string) {
    interface Stream {
      last: Partial<Record<P, never>>;
      fns: Set<{ part: P; onChange: (v: never) => void; onError: (e: unknown) => void }>;
      stop: () => void;
    }
    const streams = new Map<string, Stream>();
    return (id: string, part: P, onChange: (v: never) => void, onError: (e: unknown) => void) => {
      let s = streams.get(id);
      if (!s) {
        const made: Stream = { last: {}, fns: new Set(), stop: () => {} };
        made.stop = watch(
          what,
          id,
          (msg: { part: P; value: never }) => {
            made.last[msg.part] = msg.value;
            made.fns.forEach((f) => f.part === msg.part && f.onChange(msg.value));
          },
          (e) => made.fns.forEach((f) => f.onError(e)),
        );
        streams.set(id, made);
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
        streams.delete(id);
      };
    };
  }
  const watchBoth = createMux<'people' | 'comments'>('people');
  const watchMine = createMux<'shares' | 'published'>('shares');
  const server: CollabServer = {
    watchMyShares: (_who, onChange, onError) => watchMine('', 'shares', onChange, onError),
    watchShare: (_who, id, onChange, onError) => watch('share', id, onChange, onError),
    watchPeople: (_who, id, onChange, onError) => watchBoth(id, 'people', onChange, onError),
    read: (_who, id) => call('call', 'read', id) as Promise<{ data: string; rev: number }>,
    write: (_who, id, data, client, rev) => call('call', 'write', id, data, client, rev) as Promise<boolean>,
    createShare: async (_who, ...args) => void (await call('call', 'createShare', ...args)),
    join: async (_who, ...args) => (await call('call', 'join', ...args)) === true,
    leave: async (_who, ...args) => void (await call('call', 'leave', ...args)),
    removePerson: async (_who, ...args) => void (await call('call', 'removePerson', ...args)),
    makeLink: async (_who, ...args) => void (await call('call', 'makeLink', ...args)),
    linksOff: async (_who, ...args) => void (await call('call', 'linksOff', ...args)),
    setRole: async (_who, ...args) => void (await call('call', 'setRole', ...args)),
    deleteShare: async (_who, ...args) => void (await call('call', 'deleteShare', ...args)),
    stillThere: async (_who, ...args) => (await call('call', 'stillThere', ...args)) === true,
    watchComments: (_who, id, onChange, onError) => watchBoth(id, 'comments', onChange, onError),
    addComment: async (_who, ...args) => void (await call('call', 'addComment', ...args)),
    resolveComment: async (_who, ...args) => void (await call('call', 'resolveComment', ...args)),
    deleteComment: async (_who, ...args) => void (await call('call', 'deleteComment', ...args)),
    deleteMyComments: async (_who, ...args) => void (await call('call', 'deleteMyComments', ...args)),
  };
  const pub: PublicPageBackend = {
    watchMyPublished: (onChange, onError) => watchMine('', 'published', onChange as (v: never) => void, onError),
    publish: async (boardId, pid, data) => String(await call('public-call', 'publish', boardId, pid, data)),
    updatePublished: async (pid, data) => {
      const res = await call('public-call', 'updatePublished', pid, data);
      return typeof res === 'boolean' ? res : undefined;
    },
    setPublishedAllowCopy: async (pid, allow) => void (await call('public-call', 'setPublishedAllowCopy', pid, allow)),
    unpublish: async (boardId, pid) => void (await call('public-call', 'unpublish', boardId, pid)),
    readPublished: async (pid) => (await call('public-call', 'readPublished', pid)) as PublicPageDoc | null,
  };
  return { collab: serverBackend(server, person), pub };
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
        if (events.readyState === EventSource.CLOSED) {
          onError(new CallError('unavailable', 'closed'));
        }
      };
      return () => events.close();
    },
  };
}

/** Starts editing together for a demo person (local runs only). */
export async function startDemo(person: Person) {
  const [{ appStore }, { startSharing }, { startPublishing }, { collab, joinFromAddress }, { copyFromAddress }, { offerTrial }, { flushWhenHidden }, { activeVersionStore }, { deleteAccountData }, { account, finishDeletion }, { feedback }] = await Promise.all([
    import('../store/appStore'),
    import('../store/sharing'),
    import('../store/publicPage'),
    import('./collabSession'),
    import('./publicCopy'),
    import('./trialOffer'),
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
  const { collab: backend, pub: pubBackend } = demoBackends(person);
  const linked = fromLink();
  const start = () => {
    const next = startSharing(appStore, backend, {
      client: crypto.randomUUID(),
      storage: demoStorage(localStorage, person),
      onNotice: collab.setNotice,
      onReady: () => {
        joinFromAddress(appStore, next);
        copyFromAddress(appStore, pubBackend);
        // A board tried in this browser before (?try), as on the published site (session.ts); a demo person's boards are saved on this device alone.
        if (!linked && trialKept(() => localStorage))
          void offerTrial(appStore, localStorage, { uid: person.uid, name: `${person.name}’s account`, same: () => collab.me() === person, saved: () => true, subscribe: () => () => {} });
      },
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
  window.addEventListener('online', () => {
    active.sharing.retry();
    active.publishing.retry();
  });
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
    await finishDeletion(appStore, localStorage, person.uid, done.shareIds, `${person.uid}:`);
  });
}
