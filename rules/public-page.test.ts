// Public read-only pages (job 378, H10): a signed-out reader can read a published board (and
// only that board), cannot list all published boards, cannot write to it, cannot read unpublished
// boards or anyone's private boards/sub-boards, and loses read access as soon as the owner
// unpublishes it. Nobody except the owner can publish, update, or unpublish.
// Unpublishing keeps a `published/{pid}/private/meta` tombstone (`unpublished: true`) so nobody
// (not even the owner) can ever reuse an old link; tombstones are deleted only on account deletion.
// Run with `npm run test:rules`.
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { describe, it } from 'vitest';
import { as, asUnverified, seed, signedOut, useRulesEnv } from './env';

useRulesEnv();

const PID = 'pub1234567890abcdef12345';
const PID2 = 'pub9876543210fedcba54321';
const BOARD_DATA = JSON.stringify({ version: 1, board: { name: 'Public Board', snap: true, cards: {}, columns: {}, order: [] }, subBoards: {} });

/** Publishes board `boardId` under `pid` as `uid`, in one atomic batch (as database.ts does). */
function publishBatch(db: Firestore, uid: string, boardId: string, pid = PID, data = BOARD_DATA) {
  const b = writeBatch(db);
  b.set(doc(db, 'published', pid), { data, updatedAt: serverTimestamp() });
  b.set(doc(db, 'published', pid, 'private', 'meta'), { owner: uid, boardId });
  b.set(doc(db, 'boards', uid, 'published', boardId), { pid, publishedAt: serverTimestamp() });
  return b.commit();
}

/**
 * Unpublishes board `boardId` under `pid` as `uid`, in one atomic batch (as database.ts does):
 * deletes `published/{pid}` and `boards/{uid}/published/{boardId}`, keeps `private/meta` with
 * `{ owner, boardId, unpublished: true }` as a permanent tombstone, and indexes it under
 * `boards/{uid}/publishedTombstones/{pid}` for account deletion.
 */
function unpublishBatch(db: Firestore, uid: string, boardId: string, pid = PID) {
  const b = writeBatch(db);
  b.delete(doc(db, 'published', pid));
  b.update(doc(db, 'published', pid, 'private', 'meta'), { unpublished: true });
  b.delete(doc(db, 'boards', uid, 'published', boardId));
  b.set(doc(db, 'boards', uid, 'publishedTombstones', pid), { unpublishedAt: serverTimestamp() });
  return b.commit();
}

/** Seeds an already-published board owned by `owner`. */
function seedPublished(owner = 'alice', boardId = 'b1', pid = PID, data = BOARD_DATA) {
  return seed({
    [`published/${pid}`]: { data, updatedAt: 1 },
    [`published/${pid}/private/meta`]: { owner, boardId },
    [`boards/${owner}/published/${boardId}`]: { pid, publishedAt: 1 },
  });
}

describe('public pages: reading', () => {
  it('a signed-out reader can read a published board and cannot write to it', async () => {
    await seedPublished('alice', 'b1', PID);
    const anon = signedOut();
    await assertSucceeds(getDoc(doc(anon, 'published', PID)));
    await assertFails(updateDoc(doc(anon, 'published', PID), { data: '{}', updatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(anon, 'published', PID), { data: '{}', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(anon, 'published', PID)));
  });

  it('a signed-out reader is refused when reading an unpublished (nonexistent) board', async () => {
    // Catches mutation: rules that let a signed-out reader read an unpublished board (e.g. `allow get: if true`).
    await assertFails(getDoc(doc(signedOut(), 'published', PID)));
  });

  it('after unpublishing, reading the page is refused and the tombstone stays owner-only', async () => {
    // Catches mutation: an Unpublish that leaves the page readable.
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(getDoc(doc(signedOut(), 'published', PID)));
    await assertSucceeds(unpublishBatch(as('alice'), 'alice', 'b1', PID));
    await assertFails(getDoc(doc(signedOut(), 'published', PID)));
    // Tombstone is readable by owner only, never by signed-out readers or other users.
    await assertSucceeds(getDoc(doc(as('alice'), 'published', PID, 'private', 'meta')));
    await assertFails(getDoc(doc(signedOut(), 'published', PID, 'private', 'meta')));
    await assertFails(getDoc(doc(as('bob'), 'published', PID, 'private', 'meta')));
  });

  it('a signed-out reader cannot list published boards, read private metadata, or reach unpublished sub-boards or other user data', async () => {
    await seedPublished('alice', 'b1', PID);
    await seed({
      'boards/alice': { data: '{"boards":{"b1":{},"sub-private":{"name":"Secret"}}}', client: 'c', updatedAt: 1 },
      'boards/bob': { data: '{"boards":{"home":{"name":"Bob Private"}}}', client: 'c', updatedAt: 1 },
      'shared/s1': { owner: 'alice', root: 'b2', link: null, data: '{}', client: 'c', rev: 1, updatedAt: 1 },
    });
    const anon = signedOut();
    // Cannot enumerate published pages.
    await assertFails(getDocs(collection(anon, 'published')));
    // Cannot read owner metadata under published/{pid}/private/meta.
    await assertFails(getDoc(doc(anon, 'published', PID, 'private', 'meta')));
    // Cannot read owner's private boards (including unpublished sub-boards) or indexes.
    await assertFails(getDoc(doc(anon, 'boards', 'alice')));
    await assertFails(getDoc(doc(anon, 'boards', 'alice', 'published', 'b1')));
    await assertFails(getDocs(collection(anon, 'boards', 'alice', 'published')));
    await assertFails(getDocs(collection(anon, 'boards', 'alice', 'publishedTombstones')));
    // Cannot read any other user's data or shared boards.
    await assertFails(getDoc(doc(anon, 'boards', 'bob')));
    await assertFails(getDoc(doc(anon, 'shared', 's1')));
  });
});

describe('public pages: tombstones prevent link reuse and clean up on account deletion', () => {
  it('once unpublished, nobody (neither the owner nor anyone else) can reuse the old pid', async () => {
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(unpublishBatch(as('alice'), 'alice', 'b1', PID));

    // Alice cannot recreate published/{pid} under the tombstoned pid.
    await assertFails(setDoc(doc(as('alice'), 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp() }));
    // Alice cannot reset unpublished back to false.
    await assertFails(updateDoc(doc(as('alice'), 'published', PID, 'private', 'meta'), { unpublished: false }));
    // Alice cannot delete the tombstone outside account deletion to free the pid.
    await assertFails(deleteDoc(doc(as('alice'), 'published', PID, 'private', 'meta')));

    // Bob cannot recreate published/{pid} or overwrite Alice's tombstone.
    await assertFails(setDoc(doc(as('bob'), 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp() }));
    await assertFails(publishBatch(as('bob'), 'bob', 'b9', PID));
    await assertFails(deleteDoc(doc(as('bob'), 'published', PID, 'private', 'meta')));

    // Republishing with a brand-new pid succeeds for Alice.
    await assertSucceeds(publishBatch(as('alice'), 'alice', 'b1', PID2));
  });

  it('during account deletion, the owner can delete both active published pages and tombstoned meta docs (others still cannot)', async () => {
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(unpublishBatch(as('alice'), 'alice', 'b1', PID));
    await seedPublished('alice', 'b2', PID2);
    // Mark Alice's account as being deleted (as deleteAccountData does before deleteOwnData).
    await seed({ 'boards/alice': { deleting: 'done', client: 'c', updatedAt: 1 } });

    // Bob still cannot delete Alice's tombstone or active published page.
    await assertFails(deleteDoc(doc(as('bob'), 'published', PID, 'private', 'meta')));
    const bobActive = writeBatch(as('bob'));
    bobActive.delete(doc(as('bob'), 'published', PID2));
    bobActive.delete(doc(as('bob'), 'published', PID2, 'private', 'meta'));
    await assertFails(bobActive.commit());

    // Alice deletes her tombstoned meta doc and tombstone index.
    const delTomb = writeBatch(as('alice'));
    delTomb.delete(doc(as('alice'), 'published', PID, 'private', 'meta'));
    delTomb.delete(doc(as('alice'), 'boards', 'alice', 'publishedTombstones', PID));
    await assertSucceeds(delTomb.commit());

    // Alice deletes her active published page + meta doc + index in one batch.
    const delActive = writeBatch(as('alice'));
    delActive.delete(doc(as('alice'), 'published', PID2));
    delActive.delete(doc(as('alice'), 'published', PID2, 'private', 'meta'));
    delActive.delete(doc(as('alice'), 'boards', 'alice', 'published', 'b2'));
    await assertSucceeds(delActive.commit());
  });
});

describe('public pages: only the owner can publish, update, or unpublish', () => {
  it('the owner can publish, update live edits, and unpublish', async () => {
    const alice = as('alice');
    await assertSucceeds(publishBatch(alice, 'alice', 'b1', PID));
    await assertSucceeds(updateDoc(doc(alice, 'published', PID), { data: '{"version":1,"updated":true}', updatedAt: serverTimestamp() }));
    await assertSucceeds(unpublishBatch(alice, 'alice', 'b1', PID));
  });

  it('nobody else (another signed-in user, unverified user, or signed-out reader) can publish for Alice, update, or unpublish', async () => {
    await seedPublished('alice', 'b1', PID);
    const bob = as('bob');
    const unverified = asUnverified('alice');
    const anon = signedOut();

    // Bob cannot update or delete Alice's published page or metadata or index.
    await assertFails(updateDoc(doc(bob, 'published', PID), { data: '{"hack":true}', updatedAt: serverTimestamp() }));
    await assertFails(deleteDoc(doc(bob, 'published', PID)));
    await assertFails(unpublishBatch(bob, 'alice', 'b1', PID));
    await assertFails(getDoc(doc(bob, 'published', PID, 'private', 'meta')));
    await assertFails(getDoc(doc(bob, 'boards', 'alice', 'published', 'b1')));

    // Bob cannot publish a page claiming Alice as owner.
    await assertFails(publishBatch(bob, 'alice', 'b2', PID2));

    // Unverified and signed-out cannot publish or unpublish.
    await assertFails(publishBatch(unverified, 'alice', 'b2', PID2));
    await assertFails(unpublishBatch(unverified, 'alice', 'b1', PID));
    await assertFails(publishBatch(anon, 'alice', 'b2', PID2));
    await assertFails(unpublishBatch(anon, 'alice', 'b1', PID));
  });

  it('rejects bad shapes: short/unsafe pid, extra fields, oversized data, orphaned metadata, unpublish without tombstone, and publishing while deleting account', async () => {
    const alice = as('alice');
    // Short pid refused.
    await assertFails(publishBatch(alice, 'alice', 'b1', 'short'));
    // Extra field (like owner UID) on published doc refused.
    const extraBatch = writeBatch(alice);
    extraBatch.set(doc(alice, 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp(), owner: 'alice' });
    extraBatch.set(doc(alice, 'published', PID, 'private', 'meta'), { owner: 'alice', boardId: 'b1' });
    await assertFails(extraBatch.commit());

    // Data over 900,000 chars refused.
    await assertFails(publishBatch(alice, 'alice', 'b1', PID, 'x'.repeat(900001)));

    // Published doc without private/meta refused.
    await assertFails(setDoc(doc(alice, 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp() }));

    // Private/meta without published doc refused.
    await assertFails(setDoc(doc(alice, 'published', PID, 'private', 'meta'), { owner: 'alice', boardId: 'b1' }));

    // Deleting published doc without tombstoning private/meta (outside account deletion) refused.
    await seedPublished('alice', 'b1', PID);
    await assertFails(deleteDoc(doc(alice, 'published', PID)));

    // Tombstoning private/meta while leaving published/{pid} alive refused (catches half-unpublish).
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { unpublished: true }));

    // Mutating owner or boardId on private/meta refused.
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { owner: 'bob' }));
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { boardId: 'other' }));

    // Publishing while account is being deleted is refused.
    await seed({ 'boards/alice': { deleting: 'started', client: 'c', updatedAt: 1 } });
    await assertFails(publishBatch(alice, 'alice', 'b2', PID2));
  });
});
