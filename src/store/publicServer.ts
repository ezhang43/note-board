import type { Person } from './collab.ts';

// Shared interfaces and in-memory pretend server for public read-only pages (job 378, H10).
// Kept separate from `publicPage.ts` with no extensionless runtime imports so Vite's config
// loader (`src/sync/devServer.ts`) can import it cleanly.

const PUBLIC_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

export interface PublishedEntry {
  boardId: string;
  pid: string;
}

export interface PublicPageDoc {
  data: string;
}

/** Owner operations for publishing, updating, and unpublishing boards. */
export interface PublicPageBackend {
  watchMyPublished(onChange: (entries: PublishedEntry[]) => void, onError: (e: unknown) => void): () => void;
  /**
   * Publishes `boardId` under `pid` if no active index entry exists on the server; if another device
   * already published `boardId`, returns that existing `pid` without creating an orphan page.
   */
  publish(boardId: string, pid: string, data: string): Promise<string>;
  updatePublished(pid: string, data: string): Promise<void>;
  unpublish(boardId: string, pid: string): Promise<void>;
  /** One-shot read of `published/{pid}` (for hydrating allowCopy and copying a public board into an account). */
  readPublished?(pid: string): Promise<PublicPageDoc | null>;
  /**
   * Asks the server itself whether `boardId` is still among this person's boards or in a share they are on (true
   * too when that can't be told). Fails without a connection. Left out by the pretend servers, whose word is final.
   */
  stillOnline?(boardId: string): Promise<boolean>;
}

/** Signed-out reader interface for watching a single public page live. */
export interface PublicPageReader {
  watchPublic(pid: string, onChange: (doc: PublicPageDoc | null) => void, onError: (e: unknown) => void): () => void;
}

/** Pretend server interface (for unit tests and `npm run dev`). */
export interface PublicPageServer {
  watchMyPublished(who: Person, onChange: (entries: PublishedEntry[]) => void, onError: (e: unknown) => void): () => void;
  watchPublic(pid: string, onChange: (doc: PublicPageDoc | null) => void, onError: (e: unknown) => void): () => void;
  publish(who: Person, boardId: string, pid: string, data: string): Promise<string>;
  updatePublished(who: Person, pid: string, data: string): Promise<void>;
  unpublish(who: Person, boardId: string, pid: string): Promise<void>;
  readPublished?(pid: string): Promise<PublicPageDoc | null>;
}

/** Reads `published/{pid}` once from a `PublicPageReader` and unsubscribes immediately. */
export function readPublicOnce(reader: PublicPageReader, pid: string): Promise<PublicPageDoc | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stop: (() => void) | null = null;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      stop?.();
      fn();
    };
    stop = reader.watchPublic(
      pid,
      (doc) => finish(() => resolve(doc)),
      (err) => {
        const code = (err as { code?: string })?.code;
        if (code === 'permission-denied' || code === 'not-found') finish(() => resolve(null));
        else finish(() => reject(err));
      },
    );
    if (settled) stop();
  });
}

class NotAllowed extends Error {
  code = 'permission-denied';
}

export function publicServerBackend(server: PublicPageServer, me: Person): PublicPageBackend {
  return {
    watchMyPublished: (onChange, onError) => server.watchMyPublished(me, onChange, onError),
    publish: (boardId, pid, data) => server.publish(me, boardId, pid, data),
    updatePublished: (pid, data) => server.updatePublished(me, pid, data),
    unpublish: (boardId, pid) => server.unpublish(me, boardId, pid),
    ...(server.readPublished ? { readPublished: (pid) => server.readPublished!(pid) } : {}),
  };
}

/**
 * In-memory pretend server enforcing the same access rules as firestore.rules:
 * - Signed-out readers can only read an existing `published/{pid}` document (never missing/unpublished ones,
 *   never owner metadata, never other boards).
 * - Only the owner can publish, update, or unpublish.
 * - Publishing an already-indexed board returns the existing `pid` (transaction semantics: never overwrites
 *   the index with a different `pid` or creates an orphan page).
 * - Unpublishing immediately deletes the document, keeps a permanent tombstone for `pid` so nobody can
 *   reuse the old link, and notifies active readers with `permission-denied`.
 * - `control.offline` simulates being offline (all writes fail until back online).
 */
export function memoryPublicServer(deliver: (fn: () => void) => void = (fn) => setTimeout(fn, 0)) {
  const docs = new Map<string, { data: string; owner: string; boardId: string }>();
  const tombstones = new Set<string>();
  const byOwner = new Map<string, Map<string, string>>();
  const watchers = new Set<() => void>();
  const control = { offline: false };
  const notify = () => deliver(() => watchers.forEach((w) => w()));

  const ownerMap = (uid: string) => {
    let m = byOwner.get(uid);
    if (!m) {
      m = new Map();
      byOwner.set(uid, m);
    }
    return m;
  };

  function watch(fn: () => void) {
    watchers.add(fn);
    deliver(fn);
    return () => {
      watchers.delete(fn);
    };
  }

  const server: PublicPageServer = {
    watchMyPublished(who, onChange) {
      let last = '';
      return watch(() => {
        const entries: PublishedEntry[] = [...(byOwner.get(who.uid)?.entries() ?? [])]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([boardId, pid]) => ({ boardId, pid }));
        const json = JSON.stringify(entries);
        if (json !== last) {
          last = json;
          onChange(entries);
        }
      });
    },
    watchPublic(pid, onChange, onError) {
      let last = '';
      let stopped = false;
      let stop = () => {};
      stop = watch(() => {
        if (stopped) return;
        const d = docs.get(pid);
        if (!d) {
          stopped = true;
          stop();
          onError(new NotAllowed('Not published'));
          return;
        }
        if (d.data !== last) {
          last = d.data;
          onChange({ data: d.data });
        }
      });
      return () => {
        stopped = true;
        stop();
      };
    },
    async publish(who, boardId, pid, data) {
      if (control.offline) throw new Error('offline');
      if (!who?.uid || !PUBLIC_ID_RE.test(pid) || data.length > 900000) throw new NotAllowed('Not allowed');
      // Same transaction semantics as database.ts: if boardId already has an active pid, reuse it.
      const existing = byOwner.get(who.uid)?.get(boardId);
      if (existing && docs.has(existing)) return existing;
      if (docs.has(pid) || tombstones.has(pid)) throw new NotAllowed('Not allowed');
      docs.set(pid, { data, owner: who.uid, boardId });
      ownerMap(who.uid).set(boardId, pid);
      notify();
      return pid;
    },
    async updatePublished(who, pid, data) {
      if (control.offline) throw new Error('offline');
      const d = docs.get(pid);
      if (!d || d.owner !== who?.uid || data.length > 900000) throw new NotAllowed('Not allowed');
      d.data = data;
      notify();
    },
    async unpublish(who, boardId, pid) {
      if (control.offline) throw new Error('offline');
      const d = docs.get(pid);
      if (!d || d.owner !== who?.uid) throw new NotAllowed('Not allowed');
      docs.delete(pid);
      tombstones.add(pid);
      byOwner.get(who.uid)?.delete(boardId);
      notify();
    },
    async readPublished(pid) {
      if (control.offline) throw new Error('offline');
      const d = docs.get(pid);
      return d ? { data: d.data } : null;
    },
  };

  const reader: PublicPageReader = {
    watchPublic: (pid, onChange, onError) => server.watchPublic(pid, onChange, onError),
  };

  return { server, reader, docs, control, backendFor: (who: Person) => publicServerBackend(server, who) };
}
