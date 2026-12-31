import { deleteUser, type User } from 'firebase/auth';
import { HELPER_URL, helperDisconnect } from '../calendar/helper';
import {
  addDoc,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  initializeFirestore,
  orderBy,
  query,
  onSnapshot,
  persistentLocalCache,
  persistentMultipleTabManager,
  runTransaction,
  serverTimestamp,
  setDoc,
  terminate,
  updateDoc,
  waitForPendingWrites,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type QuerySnapshot,
  type Transaction,
} from 'firebase/firestore';
import type { Comment } from '../model/comments';
import { isPublicId, readAllowCopyFlag, withPublicAllowCopy } from '../model/publicPage';
import type { AccountBackend } from '../store/account';
import { above, googlePhoto, lowers, NO_LINKS, personFrom, ROLES, type CollabBackend, type Links, type NewKeys, type Role, type ShareDoc } from '../store/collab';
export { startPublishing } from '../store/publicPage';
import type { PublicPageBackend } from '../store/publicPage';
import { clientText, readClient } from '../model/saves';
import { readWorkspace } from '../model/workspace';
// Sync of the person's own boards comes with it: the sign-in screen has no use for it.
export { startSync } from '../store/sync';
import type { Remote } from '../store/sync';
import { ONLINE_LIMIT } from '../store/syncLimits';
import type { VersionStore } from '../store/versions';
import { app } from './firebase';

// Firebase's database (Firestore): loaded only once someone is signed in (job 169), so the sign-in
// screen downloads only Firebase's sign-in code. session.ts brings it in with import('./database').

// Keeps a copy on the device, so the board opens and can be edited offline;
// changes made offline are uploaded when the connection returns.
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

/**
 * Deleting `user`'s account (job #63): everything under boards/{uid} (their boards, version history
 * and list of shares), the shares they shared and their records on the others (through `shares`),
 * and the sign-in. Their boards first get a marker set by this page (`client`), replaced once the shares
 * are dealt with by one that says it is done, holds no boards and stays (review 137-A H5; firestore.rules). Reads go to the server, so
 * without a connection it fails at once rather than working from the offline copy.
 */
// simple: a connection lost part-way leaves the deletes already sent waiting until it is back (the
// panel keeps saying "Deleting…"); they then finish, and running it again is fine.
export function accountRemote(user: User, shares: CollabBackend, client: string): AccountBackend {
  const own = doc(db, 'boards', user.uid);
  return {
    async myShares() {
      const list = await getDocsFromServer(collection(own, 'shared'));
      return Promise.all(
        list.docs.map(async (d) => {
          try {
            const snap = await getDocFromServer(doc(db, 'shared', d.id));
            return { id: d.id, owner: snap.exists() ? String(snap.data().owner) : null };
          } catch (e) {
            // No longer one of its people (removed): only their own records of it are left to delete.
            if ((e as { code?: string }).code === 'permission-denied') return { id: d.id, owner: null };
            throw e;
          }
        }),
      );
    },
    deleteShare: shares.deleteShare,
    // Their comments first (job 161, PR 4): once off the board they can't read them to find them.
    async leave(id) {
      await shares.deleteMyComments(id);
      await shares.leave(id);
    },
    async markDeleting() {
      if ((await getDocFromServer(own)).data()?.deleting === 'done') return;
      await setDoc(own, { deleting: 'started', client, updatedAt: serverTimestamp() }, { merge: true });
    },
    unmarkDeleting() {
      updateDoc(own, { deleting: deleteField() }).catch(() => {
        // Refused (no boards in it) or not sent: this page's sync puts its boards back instead.
      });
    },
    async deleteOwnData() {
      const [versions, versionData, shared, pubSnap, tombSnap] = await Promise.all(
        ['versions', 'versionData', 'shared', 'published', 'publishedTombstones'].map((name) => getDocsFromServer(collection(own, name))),
      );
      // During account deletion (boards/{uid} has `deleting`), unpublish every active public page and
      // replace every private/meta (active or already tombstoned) with an ownerless `{ unpublished: true }`
      // tombstone so no user data stays and old links remain permanently unclaimable.
      // Each index doc is deleted ONLY in the same atomic batch as its page/meta, and errors (including
      // permission-denied) propagate so a retry can still find and finish any page that failed.
      for (const d of pubSnap.docs) {
        const pid = d.data().pid;
        if (typeof pid !== 'string' || !isPublicId(pid)) {
          await deleteDoc(d.ref);
          continue;
        }
        const batch = writeBatch(db);
        batch.delete(doc(db, 'published', pid));
        batch.set(doc(db, 'published', pid, 'private', 'meta'), { unpublished: true });
        batch.delete(d.ref);
        await batch.commit();
      }
      for (const d of tombSnap.docs) {
        const pid = d.id;
        if (!isPublicId(pid)) {
          await deleteDoc(d.ref);
          continue;
        }
        const batch = writeBatch(db);
        batch.set(doc(db, 'published', pid, 'private', 'meta'), { unpublished: true });
        batch.delete(d.ref);
        await batch.commit();
      }
      // Only versions, versionData, and shared belong in the bulk delete (published indexes are already removed above).
      const refs = [versions, versionData, shared].flatMap((s) => s.docs.map((d) => d.ref));
      // A batch takes at most 500 writes.
      for (let i = 0; i < refs.length; i += 400) {
        const batch = writeBatch(db);
        refs.slice(i, i + 400).forEach((ref) => batch.delete(ref));
        await batch.commit();
      }
    },
    markDeleted: () => setDoc(own, { deleting: 'done', client, updatedAt: serverTimestamp() }),
    // The calendar helper's connection (owner decision 2026-11-20), only when the helper is on.
    disconnectCalendar: HELPER_URL ? async () => helperDisconnect(await user.getIdToken()) : undefined,
    deleteUser: () => deleteUser(user),
  };
}

/**
 * Feedback (owner request, job #69): one note in the feedback collection, with who sent it (so the
 * owner can reply) and when. The rules let a person only add their own; the owner reads them in the
 * Firebase console. Resolves once the server has it; rejects if it is refused.
 */
export function sendFeedback(user: User, text: string) {
  return addDoc(collection(db, 'feedback'), { text, uid: user.uid, email: user.email, sentAt: serverTimestamp() });
}

/** Clears this device's offline copy of the online data (after deleting an account; never fails). */
export async function clearOfflineCopy() {
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch {
    // Another tab still has it open: it stays until the browser's data is cleared (review 181-A L4,
    // still open). Nothing in the app reads it.
  }
}

/** The signed-in person's board, stored as one Firestore document: boards/{uid}. */
const savedAt = (d: DocumentData | undefined) => (typeof d?.updatedAt?.toMillis === 'function' ? (d.updatedAt.toMillis() as number) : undefined);

export function boardRemote(uid: string): Remote {
  const ref = doc(db, 'boards', uid);
  return {
    watch(onChange, onError) {
      let opened = false;
      return onSnapshot(
        ref,
        { includeMetadataChanges: true },
        (snap) => {
          const pending = snap.metadata.hasPendingWrites;
          const d = snap.exists() ? snap.data() : undefined;
          const data = typeof d?.data === 'string' ? d.data : null;
          // The account being deleted (review 137-A H5): passed on once the server has it, like a board
          // (an unsent one is skipped below, as `data` is null or the page has opened).
          const deleting = d?.deleting === 'started' || d?.deleting === 'done' ? (d.deleting as 'started' | 'done') : null;
          // Our own write, not yet confirmed by the server: skipped, except to open the board. Saves
          // this device hadn't sent when it was last closed stay unconfirmed while offline, so the
          // board opens from them (job 92: it stayed on "Opening your board…"); they are its newest
          // copy, and the server ends up with them once they arrive. They are marked `pending`.
          // simple: an unsent delete (or anything but a board) is skipped, so it is never taken for
          // "no board" (which would upload this device's boards again); reopened offline it still
          // waits on "Opening your board…". Only deleting the account makes one.
          if (pending && (opened || data === null || deleting)) return;
          // "No board" from the offline copy may just mean it hasn't been downloaded yet.
          if (!d && snap.metadata.fromCache) return;
          opened = true;
          if (deleting) return onChange({ data: data ?? '', client: String(d?.client ?? ''), deleting, ...(snap.metadata.fromCache ? { cached: true as const } : {}) });
          onChange(
            data === null
              ? null
              : { data, ...readClient(String(d?.client ?? '')), ...(savedAt(d) === undefined ? {} : { at: savedAt(d) }), ...(pending ? { pending: true } : {}), ...(snap.metadata.fromCache ? { cached: true } : {}) },
          );
        },
        onError,
      );
    },
    write({ client, save, also }, combine) {
      // A transaction: the newest boards online are read and saved over in one go, and it runs again
      // if another device saved in between. It fails without a connection, rather than being kept and
      // sent later over newer boards, as a plain save is (launch review, 2026-12-23).
      return runTransaction(db, async (tx) => {
        const d = (await tx.get(ref)).data();
        const { saves } = readClient(String(d?.client ?? ''));
        const latest = typeof d?.data === 'string' ? d.data : null;
        const data = combine(latest === null ? null : { data: latest, ...(saves ? { saves } : {}), ...(d?.deleting ? { deleting: d.deleting } : {}) });
        if (data === null) throw Object.assign(new Error('Not saved: the online boards can’t be read.'), { code: 'unreadable' });
        const readAt = savedAt(d);
        // Over a deleting marker, the rules want the page's plain name (firestore.rules), and it is always replaced.
        if (data !== latest || d?.deleting) tx.set(ref, { data, client: d?.deleting ? client : clientText(client, save, { ...also, ...Object.fromEntries(Object.entries(saves ?? {}).map(([page, n]) => [page, Math.max(n, also?.[page] ?? 0)])) }), updatedAt: serverTimestamp() });
        return { data, ...(readAt === undefined ? {} : { readAt }) };
      });
    },
  };
}

/**
 * Version history online (owner request), shared by every device: boards/{uid}/versions/{id}
 * holds what the list shows, boards/{uid}/versionData/{id} the board itself, so the list loads
 * quickly. Needs the rules in firestore.rules (they cover everything under boards/{uid}).
 */
export function versionsRemote(uid: string): VersionStore {
  const metas = collection(db, 'boards', uid, 'versions');
  const datas = collection(db, 'boards', uid, 'versionData');
  return {
    limit: ONLINE_LIMIT,
    async list() {
      const snap = await getDocs(query(metas, orderBy('savedAt', 'desc')));
      return snap.docs.map((d) => {
        const v = d.data();
        return { id: d.id, savedAt: Number(v.savedAt), cards: Number(v.cards ?? 0), columns: Number(v.columns ?? 0), ...(typeof v.boards === 'number' ? { boards: v.boards } : {}), ...(typeof v.hash === 'string' ? { hash: v.hash } : {}), ...(v.kind === 'outside' ? { kind: v.kind } : {}) };
      });
    },
    async get(id) {
      const snap = await getDoc(doc(datas, id));
      const data = snap.exists() ? snap.data().data : null;
      return typeof data === 'string' ? data : null;
    },
    async save(meta, data) {
      // Both in one go, so a version in the list always has its board, and offline (when a restore
      // or delete goes ahead without waiting) both are kept on this device until back online.
      const batch = writeBatch(db);
      batch.set(doc(datas, meta.id), { data });
      batch.set(doc(metas, meta.id), { savedAt: meta.savedAt, cards: meta.cards, columns: meta.columns, ...(meta.boards ? { boards: meta.boards } : {}), ...(meta.hash ? { hash: meta.hash } : {}), ...(meta.kind ? { kind: meta.kind } : {}) });
      await batch.commit();
    },
    async remove(id) {
      await deleteDoc(doc(metas, id));
      await deleteDoc(doc(datas, id));
    },
  };
}

/** The longest a refused shared board waits for this device's saves before it is watched again. */
const RECHECK_MS = 10_000;

/**
 * Watches a shared board, or its people, through `listen` (an onSnapshot call), giving `next` each
 * version. Firestore checks the rules when a watch starts, and a share made or joined here shows on
 * this device before the save that makes this person one of its people has reached the server, so
 * the server can refuse the watch for a moment (job 22: a board just shared vanished with "no
 * longer shared with you"). So a refusal before the server has shown it is only passed on if it is
 * refused again once this device's saves have arrived (or after RECHECK_MS, as another tab's saves
 * may never be reported here); till then nothing is said. Once the server has shown it, a refusal
 * is believed at once.
 */
function watchAllowed<S extends { metadata: { fromCache: boolean } }>(listen: (next: (snap: S) => void, refused: (e: { code?: string }) => void) => () => void, next: (snap: S) => void, onError: (e: unknown) => void) {
  let stopped = false;
  let checked = false;
  let stop = () => {};
  const again = () => {
    if (!stopped) start();
  };
  const start = () => {
    stop = listen(
      (snap) => {
        if (!snap.metadata.fromCache) checked = true;
        next(snap);
      },
      (e) => {
        if (e?.code !== 'permission-denied' || checked) return onError(e);
        checked = true;
        void Promise.race([waitForPendingWrites(db), new Promise((done) => setTimeout(done, RECHECK_MS))]).then(again, again);
      },
    );
  };
  start();
  return () => {
    stopped = true;
    stop();
  };
}

/**
 * Shared boards (owner request: editing together). shared/{id} holds the boards (as in
 * serializeShare) with who shared them and the shared board; shared/{id}/private/links the link key
 * (job 161: only editors can read it; a share from before keeps it in shared/{id} `link` until it
 * changes); shared/{id}/members/{uid} everyone who has it, with their role; shared/{id}/joins/{uid}
 * the key each person joined with (read by nobody); boards/{uid}/shared/{id} the shares each person
 * has. firestore.rules lets only members read a shared board, only editors change it, and someone
 * join only with a current link's key, with the role of that link.
 */
export function collabRemote(user: User): CollabBackend {
  const me = personFrom(user);
  const shareRef = (id: string) => doc(db, 'shared', id);
  const linksRef = (id: string) => doc(db, 'shared', id, 'private', 'links');
  const memberRef = (id: string, uid: string) => doc(db, 'shared', id, 'members', uid);
  const joinRef = (id: string, uid: string) => doc(db, 'shared', id, 'joins', uid);
  const mineRef = (id: string) => doc(db, 'boards', me.uid, 'shared', id);
  const notAllowed = () => Object.assign(new Error('Not allowed'), { code: 'permission-denied' });
  /** A member record's role (none, from before roles, or one not known, is edit, as in the rules). */
  const roleOf = (d: DocumentData | undefined): Role => (ROLES.includes(d?.role) ? d!.role : 'edit');
  /** The links record's keys (only text counts) and whether roles are in use (a comment or view field is there). */
  const linksIn = (d: DocumentData | undefined): Links => {
    const key = (r: Role) => (typeof d?.[r] === 'string' ? (d[r] as string) : null);
    return { edit: key('edit'), comment: key('comment'), view: key('view'), roles: Boolean(d && ('comment' in d || 'view' in d)) };
  };
  /**
   * In a transaction: the share (refused as "not allowed" once it is gone), its links, and a key
   * still kept in the share itself (one from before, counted as the edit key).
   */
  async function readLinks(tx: Transaction, id: string) {
    const snap = await tx.get(shareRef(id));
    if (!snap.exists()) throw notAllowed();
    const old = typeof snap.data().link === 'string' ? (snap.data().link as string) : null;
    const links = linksIn((await tx.get(linksRef(id))).data());
    return { links: { ...links, edit: links.edit ?? old }, old };
  }
  /**
   * In a transaction: every link of `roles` that is on gets its key from `keys`, a key still in the
   * share moving to the private record with it (job 161).
   */
  function changeLinks(tx: Transaction, id: string, now: { links: Links; old: string | null }, roles: readonly Role[], keys: NewKeys, also: DocumentData = {}) {
    const next = { ...also, ...Object.fromEntries(roles.filter((r) => now.links[r] !== null).map((r) => [r, keys[r]])) };
    if (Object.keys(next).length) tx.set(linksRef(id), next, { merge: true });
    if (now.old && 'edit' in next) tx.update(shareRef(id), { link: null });
  }
  /** Turns all three links off, in one transaction (old copies stop working for good). */
  function linksOff(id: string) {
    return runTransaction(db, async (tx) => {
      const now = await readLinks(tx, id);
      // Before roles are in use no comment or view field is added (that would shut out the app from before roles).
      tx.set(linksRef(id), now.links.roles ? { edit: null, comment: null, view: null } : { edit: null }, { merge: true });
      if (now.old) tx.update(shareRef(id), { link: null });
    });
  }
  /** `refs` in parts a batch can take (at most 500 writes). */
  const chunks = (refs: DocumentReference[]) => Array.from({ length: Math.ceil(refs.length / 400) }, (_, i) => refs.slice(i * 400, i * 400 + 400));
  /** Deletes `refs` in one batch: all or nothing. */
  function deleteAll(refs: DocumentReference[]) {
    const batch = writeBatch(db);
    refs.forEach((ref) => batch.delete(ref));
    return batch.commit();
  }
  /**
   * Whether share `id` is still there, asked of the server (for a delete this person may have made
   * already). Only members may read a share, so it isn't read: a transaction tries to delete
   * `shared/{id}/joins/-`, a record that never exists (no uid is "-"), so the delete changes nothing.
   * firestore.rules allow that delete only for the share's owner, and only while the share exists:
   * allowed means still there (true); refused means gone, or not this person's to delete (false;
   * the app asks only about shares it owns). Job share-delete-leftovers; both cases are checked on
   * the emulator in rules/share-roles.test.ts. Any other failure
   * (offline, say) is thrown: a transaction fails rather than wait for the connection.
   */
  async function stillThere(id: string) {
    try {
      await runTransaction(db, async (tx) => void tx.delete(joinRef(id, '-')));
      return true;
    } catch (e) {
      if ((e as { code?: string }).code === 'permission-denied') return false;
      throw e;
    }
  }
  return {
    me,
    stillThere,
    watchMyShares(onChange, onError) {
      // With metadata changes, so the list confirmed by the server arrives after the offline copy's.
      return onSnapshot(
        collection(db, 'boards', me.uid, 'shared'),
        { includeMetadataChanges: true },
        (snap) => onChange(snap.docs.map((d) => d.id).sort(), !snap.metadata.fromCache),
        onError,
      );
    },
    watchShare(id, onChange, onError) {
      /** The share, with the key still kept in it (one from before), if any. */
      let last: (Omit<ShareDoc, 'links'> & { link: string | null }) | null = null;
      // The links in the private record (each null while off; the edit key may still be kept in the
      // share: one from before), once that record has answered. Till then they aren't given as off
      // (undefined: the last ones stay), so a click on "Turn links on" can't replace a working link.
      let known = false;
      let got: Links = NO_LINKS;
      const send = () => {
        if (!last) return;
        const { link, ...share } = last;
        onChange({ ...share, links: known ? { ...got, edit: got.edit ?? link } : link ? { ...NO_LINKS, edit: link } : undefined });
      };
      const stopShare = watchAllowed(
        (next, refused) => onSnapshot(shareRef(id), next, refused),
        (snap: DocumentSnapshot) => {
          if (!snap.exists()) {
            // "Not there" from the offline copy may just mean it hasn't been downloaded yet.
            if (!snap.metadata.fromCache) onChange(null);
            return;
          }
          const d = snap.data();
          if (typeof d.data !== 'string' || typeof d.root !== 'string') return;
          last = { owner: String(d.owner), root: d.root, link: typeof d.link === 'string' ? d.link : null, data: d.data, client: String(d.client ?? ''), rev: Number(d.rev ?? 0) };
          send();
        },
        onError,
      );
      // Refused (not an editor, or no longer on it): no key from it; losing the board itself is left
      // to the share's own watch above to report.
      let refused = false;
      let stopLinks = () => {};
      const watchLinks = () => {
        refused = false;
        stopLinks = watchAllowed(
          (next, no) => onSnapshot(linksRef(id), next, no),
          (snap: DocumentSnapshot) => {
            // "Not there" from the offline copy may just mean it hasn't been downloaded yet.
            if (!snap.exists() && snap.metadata.fromCache) return;
            known = true;
            got = linksIn(snap.data());
            send();
          },
          () => {
            refused = true;
            known = true;
            got = NO_LINKS;
            send();
          },
        );
      };
      watchLinks();
      // Made an editor later (code review, job 161): the links, refused till then, are watched again.
      const stopMe = onSnapshot(
        memberRef(id, me.uid),
        (snap: DocumentSnapshot) => {
          if (!refused || snap.metadata.fromCache || !snap.exists() || roleOf(snap.data()) !== 'edit') return;
          stopLinks();
          watchLinks();
        },
        () => {},
      );
      return () => {
        stopShare();
        stopLinks();
        stopMe();
      };
    },
    watchPeople(id, onChange, onError) {
      return watchAllowed(
        (next, refused) => onSnapshot(collection(db, 'shared', id, 'members'), next, refused),
        (snap: QuerySnapshot) => {
          const when = (x: unknown) => (x as { toMillis?: () => number } | null)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;
          const people = snap.docs
            .map((d) => ({ uid: d.id, name: String(d.data().name ?? ''), photo: googlePhoto(d.data().photo), role: roleOf(d.data()), at: when(d.data().joinedAt) }))
            .sort((a, b) => a.at - b.at)
            .map(({ uid, name, photo, role }) => ({ uid, name, photo, role }));
          onChange(people);
        },
        onError,
      );
    },
    updateShare(id, change, client) {
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(shareRef(id));
        if (!snap.exists()) throw notAllowed();
        const data = String(snap.data().data);
        const rev = Number(snap.data().rev ?? 0);
        const next = change(data);
        if (next === null || next === data) return { data, rev };
        tx.update(shareRef(id), { data: next, client, rev: rev + 1, updatedAt: serverTimestamp() });
        return { data: next, rev: rev + 1 };
      });
    },
    async createShare(id, root, link, data, client) {
      // Transaction instead of a batch so sharing rejects immediately when offline instead of hanging forever.
      await runTransaction(db, async (tx) => {
        tx.set(shareRef(id), { owner: me.uid, root, link: null, data, client, rev: 1, updatedAt: serverTimestamp() });
        tx.set(linksRef(id), { edit: link });
        tx.set(memberRef(id, me.uid), { name: me.name, photo: me.photo, role: 'edit', joinedAt: serverTimestamp() });
        tx.set(mineRef(id), { joinedAt: serverTimestamp() });
      });
    },
    async join(id, key) {
      // Whether this join adds them (owner decision, 2026-10-18), asked of the server before joining:
      // only members may read a member record, so "not allowed" means they weren't on it.
      // simple: any other answer (offline, say) counts as "maybe on it": nobody is taken off then, so
      // a newcomer could stay on a refused share, invisible (rare); and the read and the write are two
      // steps, so a join from another tab in between isn't seen. Upgrade if either shows up.
      const had = await getDocFromServer(memberRef(id, me.uid)).then(
        (snap) => (snap.exists() ? roleOf(snap.data()) : null),
        (e: unknown) => ((e as { code?: string }).code === 'permission-denied' ? null : undefined),
      );
      // The key goes in a record nobody can read, in the same step (job 161): the rules check it there
      // and allow only the role of that key. Which role that is only the rules know (the links are
      // hidden from all but editors), so each is tried from the highest down, stopping at the role
      // the person already has: their own record may always be written again with it, so opening a
      // lower-role link never lowers them.
      // simple: up to three tries (each refused one is a round trip); a hint in the link would save
      // them, at the cost of links people could edit. Upgrade if joining feels slow.
      // Each try is a transaction, not a batch (code review): a batch shows on this device before the
      // server answers, so a refused "edit" try would show the person as an editor for a moment.
      const tries = had ? ROLES.slice(0, ROLES.indexOf(had) + 1) : ROLES;
      let refused: unknown = notAllowed();
      for (const role of tries) {
        try {
          await runTransaction(db, async (tx) => {
            tx.set(joinRef(id, me.uid), { key });
            // Merged: someone who may be on it already keeps their place in the list, and an old key the
            // rules want unchanged (only someone surely new gets the time they joined).
            tx.set(memberRef(id, me.uid), had === null ? { name: me.name, photo: me.photo, role, joinedAt: serverTimestamp() } : { name: me.name, photo: me.photo, role }, { merge: true });
            tx.set(mineRef(id), { joinedAt: serverTimestamp() });
          });
          return had === null;
        } catch (e) {
          if ((e as { code?: string }).code !== 'permission-denied') throw e;
          refused = e;
        }
      }
      throw refused;
    },
    async leave(id) {
      // One transaction (fails immediately offline instead of leaving SharePanel stuck busy): off the board
      // and off their list together, or neither. The rules let a person delete their own member record
      // even once the board is deleted or they were removed (deleting a missing record is fine).
      await runTransaction(db, async (tx) => {
        tx.delete(memberRef(id, me.uid));
        tx.delete(joinRef(id, me.uid));
        tx.delete(mineRef(id));
      });
    },
    removePerson(id, uid, keys) {
      // One transaction: removed and every link that is on changed together, or neither; which links
      // are on is read online, so a link turned off on another device stays off.
      return runTransaction(db, async (tx) => {
        const now = await readLinks(tx, id);
        tx.delete(memberRef(id, uid));
        tx.delete(joinRef(id, uid));
        changeLinks(tx, id, now, ROLES, keys);
      });
    },
    makeLink(id, role, keys) {
      return runTransaction(db, async (tx) => {
        const now = await readLinks(tx, id);
        const next: Partial<Record<Role, string>> = { [role]: keys[role] };
        // D1: the first comment or view link changes an edit link that is on, in the same step.
        if (role !== 'edit' && !now.links.roles && now.links.edit !== null) next.edit = keys.edit;
        tx.set(linksRef(id), next, { merge: true });
        if (now.old && next.edit) tx.update(shareRef(id), { link: null });
      });
    },
    linksOff,
    setRole(id, uid, role, keys) {
      return runTransaction(db, async (tx) => {
        const now = await readLinks(tx, id);
        const member = await tx.get(memberRef(id, uid));
        if (!member.exists()) throw notAllowed();
        const had = roleOf(member.data());
        if (had === role) return;
        tx.update(memberRef(id, uid), { role });
        if (!lowers(had, role)) return;
        // Lowered: the links above the new role that are on change (they may have seen them), and roles
        // count as in use from now on (code review), as for D1: the app from before roles would put
        // the new edit key in a member record or the share, where everyone on it can read it.
        changeLinks(tx, id, now, above(role), keys, now.links.roles ? {} : { comment: null, view: null });
      });
    },
    async deleteShare(id, ownerUid) {
      // Its member, joins and links records go with it (security review fix), so if its id were ever
      // used again they wouldn't let anyone into the new one; so do its comments. The rules let the
      // owner delete comments, joins and others' member records only while the share is there (or
      // goes in the same write), so the share can't go first. So that a delete failing part-way
      // (offline, refused, the tab closed) never leaves a share still open to the people on it with
      // its comments gone (job share-delete-comments, owner OK 2026-11-30):
      // - All of it in one batch when it fits (at most 500 writes): all or nothing.
      // - Otherwise (hundreds of comments or people) it is closed first: every link off, then everyone
      //   else taken off it, and only then do its comments go, the rest last. Failing part-way leaves
      //   it still shared with every comment (before everyone else is off) or seen by its owner alone
      //   (after), and Stop sharing again finishes it.
      // simple: in that big case the others see "no longer shared with you" rather than "was deleted
      // by the person who shared it". Upgrade (a "closing" mark on the share, a rules change) if
      // shares that big become common.
      // The lists are read from the server (code review): without a connection it fails at once
      // ("couldn't be deleted"), rather than deleting from an out-of-date offline copy that would
      // leave comments behind that nobody can delete once the share is gone. simple: a connection
      // lost after a read, before a delete write is sent, leaves that write waiting on this device
      // until it is back; it then goes (each write as a whole), and the big case carries on from there
      // while the page is open. The note waits too. (A read, or the links-off step, that loses the
      // connection fails instead, with the note.) Upgrade (a time limit, then stillThere to tell
      // whether the write landed) if people report a delete left waiting.
      // simple: someone joining or commenting in the moment between the last read and the write
      // that deletes the share is left behind (unreadable once the share is gone). The big case reads
      // the people again once the links are off, and the comments again right before that last write,
      // which takes the ones still there with it (a comment the owner posts from another device, say).
      // Upgrade (a "closing" mark on the share that the rules check before anyone joins or comments,
      // a rules change) if comments or people left behind this way are ever reported.
      const read = (kind: 'members' | 'comments') => getDocsFromServer(collection(db, 'shared', id, kind)).then((s) => s.docs);
      const refs = (list: { ref: DocumentReference }[]) => list.map((d) => d.ref);
      const othersOf = (members: { id: string; ref: DocumentReference }[]) => members.filter((m) => m.id !== me.uid).flatMap((m) => [m.ref, joinRef(id, m.id)]);
      const rest = [memberRef(id, me.uid), joinRef(id, me.uid), linksRef(id), shareRef(id)];
      // Once people or comments went, a failure says so (deleting an account tells the person).
      let some = false;
      const inParts = async (list: DocumentReference[]) => {
        for (const part of chunks(list)) {
          await deleteAll(part);
          some = true;
        }
      };
      try {
        const [members, comments] = await Promise.all([read('members'), read('comments')]);
        const all = [...refs(comments), ...othersOf(members), ...rest];
        if (all.length <= 500) {
          await deleteAll(all);
        } else {
          // Each list read again once nobody new can join, then once nobody else can comment (code review).
          await linksOff(id);
          await inParts(othersOf(await read('members')));
          // The comments read again until what is left fits in one write with the rest.
          let left = await read('comments');
          while (left.length + rest.length > 500) {
            await inParts(refs(left));
            left = await read('comments');
          }
          await deleteAll([...refs(left), ...rest]);
        }
      } catch (e) {
        // Refused, and the share is gone (asked of the server, stillThere): it was already deleted,
        // by a delete whose answer never came or one sent from a tab closed before it was (job
        // share-delete-leftovers). Only the owner's list entry is left.
        // (Not known, offline say: counted as still there, and this failure stands.) Only for a share
        // the app knows is this person's (`ownerUid`, read from the share): stillThere is refused for
        // anyone else too, so their refusal stands (job share-delete-notes).
        const gone = (e as { code?: string }).code === 'permission-denied' && ownerUid === me.uid && !(await stillThere(id).catch(() => true));
        if (!gone) throw some ? Object.assign(e as object, { partial: true }) : e;
        await deleteDoc(mineRef(id));
        return;
      }
      await deleteDoc(mineRef(id)).catch(() => {});
    },
    watchComments(id, onChange, onError) {
      // Comments on its cards (job 161, PR 4): shared/{id}/comments, read by everyone on it.
      const ms = (x: unknown) => (x as { toMillis?: () => number } | null)?.toMillis?.() ?? null;
      return watchAllowed(
        (next, refused) => onSnapshot(collection(db, 'shared', id, 'comments'), next, refused),
        (snap: QuerySnapshot) => {
          const list: Comment[] = [];
          for (const d of snap.docs) {
            // A comment still on its way has no server time yet: this device's estimate stands in.
            const c = d.data({ serverTimestamps: 'estimate' });
            if (typeof c.card !== 'string' || typeof c.text !== 'string' || typeof c.author !== 'string' || typeof c.name !== 'string') continue;
            list.push({ id: d.id, card: c.card, text: c.text, author: c.author, name: c.name, photo: googlePhoto(c.photo), at: ms(c.at) ?? Date.now(), resolved: c.resolved === true, resolvedAt: ms(c.resolvedAt) });
          }
          onChange(list);
        },
        onError,
      );
    },
    async addComment(id, c) {
      // Offline, kept on this device and sent once back (it shows here at once).
      await setDoc(doc(db, 'shared', id, 'comments', c.id), { card: c.card, text: c.text, author: me.uid, name: c.name, photo: c.photo, at: serverTimestamp(), resolved: false });
    },
    async resolveComment(id, commentId, resolved) {
      await updateDoc(doc(db, 'shared', id, 'comments', commentId), { resolved, resolvedAt: serverTimestamp() });
    },
    async deleteComment(id, commentId) {
      await deleteDoc(doc(db, 'shared', id, 'comments', commentId));
    },
    async deleteMyComments(id) {
      let mine: QuerySnapshot;
      try {
        mine = await getDocsFromServer(query(collection(db, 'shared', id, 'comments'), where('author', '==', me.uid)));
      } catch (e) {
        // Not on it any more (removed, or the board deleted with its comments): none can be read or deleted.
        if ((e as { code?: string }).code === 'permission-denied') return;
        throw e;
      }
      // A batch takes at most 500 writes.
      for (let i = 0; i < mine.docs.length; i += 400) {
        const batch = writeBatch(db);
        mine.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    },
  };
}

/**
 * Public read-only pages (job 378, H10):
 * - `published/{pid}` holds ONLY `{ data, updatedAt }` (sanitized single-board JSON, no owner UID).
 * - `published/{pid}/private/meta` holds `{ owner, boardId }` (owner-only; tombstoned with `{ unpublished: true }`
 *   on unpublish so nobody can ever reuse an old link; anonymized to ownerless `{ unpublished: true }` on account deletion).
 * - `boards/{uid}/published/{boardId}` indexes active published boards `{ pid, publishedAt }`.
 * - `boards/{uid}/publishedTombstones/{pid}` records tombstoned ids so account deletion anonymizes every `private/meta`.
 */
export function publicPageRemote(user: User): PublicPageBackend {
  const pubRef = (pid: string) => doc(db, 'published', pid);
  const metaRef = (pid: string) => doc(db, 'published', pid, 'private', 'meta');
  const indexRef = (boardId: string) => doc(db, 'boards', user.uid, 'published', boardId);
  const tombRef = (pid: string) => doc(db, 'boards', user.uid, 'publishedTombstones', pid);
  return {
    watchMyPublished(onChange, onError) {
      return onSnapshot(
        collection(db, 'boards', user.uid, 'published'),
        (snap) => {
          const entries = snap.docs
            .map((d) => ({ boardId: d.id, pid: String(d.data().pid ?? '') }))
            .filter((e) => isPublicId(e.pid))
            .sort((a, b) => a.boardId.localeCompare(b.boardId));
          onChange(entries);
        },
        onError,
      );
    },
    publish(boardId, pid, data) {
      // Transaction reads the server's index first so a second device (or stale snapshot) can never
      // overwrite boards/{uid}/published/{boardId} and leave an orphaned live page behind.
      return runTransaction(db, async (tx) => {
        const existing = await tx.get(indexRef(boardId));
        const currentPid = existing.exists() ? existing.data().pid : null;
        if (typeof currentPid === 'string' && isPublicId(currentPid)) return currentPid;
        tx.set(pubRef(pid), { data, updatedAt: serverTimestamp() });
        tx.set(metaRef(pid), { owner: user.uid, boardId });
        tx.set(indexRef(boardId), { pid, publishedAt: serverTimestamp() });
        return pid;
      });
    },
    async updatePublished(pid, data) {
      // Transaction reads the current server doc so a content push from one device never clobbers
      // an allowCopy toggle made on another device, and returns the server's current flag so this device stays in sync.
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(pubRef(pid));
        if (!snap.exists()) return;
        const current = snap.data().data;
        const serverAllow = typeof current === 'string' && readAllowCopyFlag(current);
        const next = withPublicAllowCopy(data, serverAllow) ?? data;
        if (next.length > ONLINE_LIMIT) return serverAllow;
        tx.update(pubRef(pid), { data: next, updatedAt: serverTimestamp() });
        return serverAllow;
      });
    },
    async setPublishedAllowCopy(pid, allow) {
      // Transaction (not updateDoc) so toggling fails fast offline instead of hanging pending forever.
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(pubRef(pid));
        if (!snap.exists()) throw Object.assign(new Error('Not published'), { code: 'not-found' });
        const current = snap.data().data;
        const next = typeof current === 'string' ? withPublicAllowCopy(current, allow) : null;
        if (!next || next.length > ONLINE_LIMIT) throw new Error('Invalid published data');
        tx.update(pubRef(pid), { data: next, updatedAt: serverTimestamp() });
      });
    },
    async readPublished(pid) {
      try {
        const snap = await getDocFromServer(pubRef(pid));
        if (!snap.exists()) return null;
        const data = snap.data().data;
        return typeof data === 'string' ? { data } : null;
      } catch (e) {
        const code = (e as { code?: string })?.code;
        if (code === 'permission-denied' || code === 'not-found') return null;
        throw e;
      }
    },
    async unpublish(boardId, pid) {
      // Transaction instead of a batch so Unpublish fails immediately offline instead of staying pending forever.
      await runTransaction(db, async (tx) => {
        tx.delete(pubRef(pid));
        tx.update(metaRef(pid), { unpublished: true });
        tx.delete(indexRef(boardId));
        tx.set(tombRef(pid), { unpublishedAt: serverTimestamp() });
      });
    },
    async stillOnline(boardId) {
      /** Boards that can't be read here (saved by a newer app, say) may have it. */
      const has = (data: unknown) => {
        const got = typeof data === 'string' ? readWorkspace(data) : null;
        return !got || got.legacy || !!got.ws.boards[boardId];
      };
      const own = await getDocFromServer(doc(db, 'boards', user.uid));
      if (!own.exists() || has(own.data().data)) return true;
      const shares = await getDocsFromServer(collection(db, 'boards', user.uid, 'shared'));
      const there = await Promise.all(
        shares.docs.map(async (s) => {
          try {
            const share = await getDocFromServer(doc(db, 'shared', s.id));
            return share.exists() && has(share.data().data);
          } catch (e) {
            // Deleted, or closed to them: its boards aren't theirs any more.
            if ((e as { code?: string }).code === 'permission-denied') return false;
            throw e;
          }
        }),
      );
      return there.includes(true);
    },
  };
}
