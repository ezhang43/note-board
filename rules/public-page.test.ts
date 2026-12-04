// Public read-only pages (job 378, H10): a signed-out reader can read a published board (and
// only that board), cannot list all published boards, cannot write to it, cannot read unpublished
// boards or anyone's private boards/sub-boards, and loses read access as soon as the owner
// unpublishes it. Nobody except the owner can publish, update, or unpublish.
// Unpublishing keeps a `published/{pid}/private/meta` tombstone (`unpublished: true`) so nobody
// (not even the owner) can ever reuse an old link; account deletion anonymizes meta to an ownerless
// `{ unpublished: true }` tombstone so no user data stays and old links remain permanently unclaimable.
// Run with `npm run test:rules`.
import { assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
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

  it('a signed-in non-owner can read a live published page and is refused on a gone page', async () => {
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(getDoc(doc(as('bob'), 'published', PID)));
    await assertFails(getDoc(doc(as('bob'), 'published', PID2)));
    await assertSucceeds(unpublishBatch(as('alice'), 'alice', 'b1', PID));
    await assertFails(getDoc(doc(as('bob'), 'published', PID)));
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

  it('a signed-out reader or other user cannot list published boards, list or collection-group query private metadata, or reach unpublished sub-boards or other user data', async () => {
    await seedPublished('alice', 'b1', PID);
    await seed({
      'boards/alice': { data: '{"boards":{"b1":{},"sub-private":{"name":"Secret"}}}', client: 'c', updatedAt: 1 },
      'boards/bob': { data: '{"boards":{"home":{"name":"Bob Private"}}}', client: 'c', updatedAt: 1 },
      'shared/s1': { owner: 'alice', root: 'b2', link: null, data: '{}', client: 'c', rev: 1, updatedAt: 1 },
    });
    const anon = signedOut();
    const bob = as('bob');
    // Cannot enumerate published pages.
    await assertFails(getDocs(collection(anon, 'published')));
    await assertFails(getDocs(collection(bob, 'published')));
    // Cannot read, list, or collection-group query published/*/private metadata.
    await assertFails(getDoc(doc(anon, 'published', PID, 'private', 'meta')));
    await assertFails(getDocs(collection(anon, 'published', PID, 'private')));
    await assertFails(getDocs(collection(bob, 'published', PID, 'private')));
    await assertFails(getDocs(collectionGroup(anon, 'private')));
    await assertFails(getDocs(collectionGroup(bob, 'private')));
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

describe('public pages: tombstones prevent link reuse before and after account deletion', () => {
  it('once unpublished, nobody (neither the owner nor anyone else) can reuse the old pid', async () => {
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(unpublishBatch(as('alice'), 'alice', 'b1', PID));

    // Alice cannot recreate published/{pid} under the tombstoned pid.
    await assertFails(setDoc(doc(as('alice'), 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp() }));
    // Alice cannot reset unpublished back to false.
    await assertFails(updateDoc(doc(as('alice'), 'published', PID, 'private', 'meta'), { unpublished: false }));
    // Alice cannot delete or anonymize the tombstone outside account deletion.
    await assertFails(deleteDoc(doc(as('alice'), 'published', PID, 'private', 'meta')));
    await assertFails(setDoc(doc(as('alice'), 'published', PID, 'private', 'meta'), { unpublished: true }));

    // Bob cannot recreate published/{pid} or overwrite Alice's tombstone.
    await assertFails(setDoc(doc(as('bob'), 'published', PID), { data: BOARD_DATA, updatedAt: serverTimestamp() }));
    await assertFails(publishBatch(as('bob'), 'bob', 'b9', PID));
    await assertFails(deleteDoc(doc(as('bob'), 'published', PID, 'private', 'meta')));

    // Republishing with a brand-new pid succeeds for Alice.
    await assertSucceeds(publishBatch(as('alice'), 'alice', 'b1', PID2));
  });

  it('during account deletion, the owner anonymizes meta to an ownerless { unpublished: true } tombstone, and afterwards nobody can publish at the old pid', async () => {
    const alice = as('alice');
    const bob = as('bob');
    await seedPublished('alice', 'b1', PID);
    await assertSucceeds(unpublishBatch(alice, 'alice', 'b1', PID));
    await seedPublished('alice', 'b2', PID2);
    // Mark Alice's account as being deleted (as deleteAccountData does before deleteOwnData).
    await seed({ 'boards/alice': { deleting: 'done', client: 'c', updatedAt: 1 } });

    // Even during account deletion, nobody can delete private/meta outright (must leave ownerless tombstone).
    await assertFails(deleteDoc(doc(alice, 'published', PID, 'private', 'meta')));
    await assertFails(deleteDoc(doc(bob, 'published', PID, 'private', 'meta')));

    // Bob cannot anonymize Alice's tombstone or active published page.
    await assertFails(setDoc(doc(bob, 'published', PID, 'private', 'meta'), { unpublished: true }));
    const bobActive = writeBatch(bob);
    bobActive.delete(doc(bob, 'published', PID2));
    bobActive.set(doc(bob, 'published', PID2, 'private', 'meta'), { unpublished: true });
    await assertFails(bobActive.commit());

    // Alice anonymizes her already-unpublished tombstone meta and removes her tombstone index.
    const anonTomb = writeBatch(alice);
    anonTomb.set(doc(alice, 'published', PID, 'private', 'meta'), { unpublished: true });
    anonTomb.delete(doc(alice, 'boards', 'alice', 'publishedTombstones', PID));
    await assertSucceeds(anonTomb.commit());

    // Alice unpublishes & anonymizes her active published page + removes its index in one batch.
    const anonActive = writeBatch(alice);
    anonActive.delete(doc(alice, 'published', PID2));
    anonActive.set(doc(alice, 'published', PID2, 'private', 'meta'), { unpublished: true });
    anonActive.delete(doc(alice, 'boards', 'alice', 'published', 'b2'));
    await assertSucceeds(anonActive.commit());

    // After account deletion: nobody (not Bob, not Alice, not signed-out) can read the ownerless meta OR claim/publish either old pid.
    await assertFails(getDoc(doc(alice, 'published', PID, 'private', 'meta')));
    await assertFails(getDoc(doc(bob, 'published', PID, 'private', 'meta')));
    await assertFails(getDoc(doc(signedOut(), 'published', PID2)));
    await assertFails(publishBatch(bob, 'bob', 'b9', PID));
    await assertFails(publishBatch(bob, 'bob', 'b9', PID2));
    await assertFails(setDoc(doc(bob, 'published', PID2), { data: BOARD_DATA, updatedAt: serverTimestamp() }));
  });
});

describe('public pages: index integrity and owner-only writes', () => {
  it('the owner can publish, update live edits, and unpublish', async () => {
    const alice = as('alice');
    await assertSucceeds(publishBatch(alice, 'alice', 'b1', PID));
    await assertSucceeds(updateDoc(doc(alice, 'published', PID), { data: '{"version":1,"updated":true}', updatedAt: serverTimestamp() }));
    await assertSucceeds(unpublishBatch(alice, 'alice', 'b1', PID));
  });

  it('refuses updating boards/{uid}/published/{boardId} to a different pid (prevents orphaned live pages)', async () => {
    await seedPublished('alice', 'b1', PID);
    const alice = as('alice');
    // Updating the index with a different pid is refused.
    await assertFails(setDoc(doc(alice, 'boards', 'alice', 'published', 'b1'), { pid: PID2, publishedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(alice, 'boards', 'alice', 'published', 'b1'), { pid: PID2 }));
    // Updating with the same pid succeeds.
    await assertSucceeds(setDoc(doc(alice, 'boards', 'alice', 'published', 'b1'), { pid: PID, publishedAt: serverTimestamp() }));
  });

  it('nobody else (another signed-in user, unverified user, or signed-out reader) can publish over Alice’s live pid, publish for Alice, update, or unpublish', async () => {
    await seedPublished('alice', 'b1', PID);
    const bob = as('bob');
    const unverified = asUnverified('alice');
    const anon = signedOut();

    // Bob cannot publish over Alice's live pid.
    await assertFails(publishBatch(bob, 'bob', 'b9', PID));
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

  it('rejects bad shapes: short/unsafe pid, extra fields, oversized data, client updatedAt, missing data, orphaned metadata, unpublish without tombstone, deleting without meta, and publishing while deleting account', async () => {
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

    // Seed a live page to test bad updates & deletes.
    await seedPublished('alice', 'b1', PID);
    // Client-supplied updatedAt refused.
    await assertFails(updateDoc(doc(alice, 'published', PID), { data: '{}', updatedAt: Timestamp.fromMillis(123456789) }));
    // Update missing `data` (replacing doc without data) refused.
    await assertFails(setDoc(doc(alice, 'published', PID), { updatedAt: serverTimestamp() }));
    // Deleting published doc without tombstoning private/meta refused.
    await assertFails(deleteDoc(doc(alice, 'published', PID)));
    // Tombstoning private/meta while leaving published/{pid} alive refused.
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { unpublished: true }));
    // Mutating owner or boardId on private/meta refused.
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { owner: 'bob' }));
    await assertFails(updateDoc(doc(alice, 'published', PID, 'private', 'meta'), { boardId: 'other' }));

    // Deleting a published doc whose meta was somehow already deleted (when not deleting account) is refused.
    await seed({ [`published/${PID2}`]: { data: BOARD_DATA, updatedAt: 1 } });
    await assertFails(deleteDoc(doc(alice, 'published', PID2)));

    // Publishing while account is being deleted is refused.
    await seed({ 'boards/alice': { deleting: 'started', client: 'c', updatedAt: 1 } });
    await assertFails(publishBatch(alice, 'alice', 'b2', 'pub3333333333333333333333'));
  });
});
