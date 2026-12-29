import { describe, expect, it } from 'vitest';
import { memoryServer, personFrom } from './collab';

// Who someone is to the people a board is shared with (review fixes, 2026-10-05).

describe('a person as others see them', () => {
  it('their Google name and photo', () => {
    expect(personFrom({ uid: 'u1', displayName: 'Erika Zhu', photoURL: 'https://lh3.googleusercontent.com/a/x', email: 'erika@example.com' })).toEqual({
      uid: 'u1',
      name: 'Erika Zhu',
      photo: 'https://lh3.googleusercontent.com/a/x',
    });
  });

  it('never their email address, even without a name', () => {
    const p = personFrom({ uid: 'u1', displayName: null, photoURL: null, email: 'erika@example.com' });
    expect(JSON.stringify(p)).not.toContain('erika');
    expect(p.name).toBe('Someone');
  });

  it('a photo only from a secure web address', () => {
    expect(personFrom({ uid: 'u1', displayName: 'E', photoURL: 'http://tracker.example/p.png' }).photo).toBeNull();
  });

  it('a photo only from Google’s photo server, so no other server sees who looks (review 181-A M2)', () => {
    const photo = (photoURL: string) => personFrom({ uid: 'u1', displayName: 'E', photoURL }).photo;
    expect(photo('https://tracker.example/p.png')).toBeNull();
    expect(photo('https://lh3.googleusercontent.com.evil.example/a')).toBeNull();
    expect(photo('https://lh5.googleusercontent.com/-abc/photo.jpg')).toBe('https://lh5.googleusercontent.com/-abc/photo.jpg');
  });
});

describe('joining a shared board (owner decision, 2026-10-18)', () => {
  it('says whether this join added the person', async () => {
    const { server } = memoryServer();
    const dan = { uid: 'dan', name: 'Dan', photo: null };
    const carol = { uid: 'carol', name: 'Carol', photo: null };
    await server.createShare(dan, 's1', 'n1', 'key', '{}', 'dan-page');
    expect(await server.join(carol, 's1', 'key')).toBe(true);
    expect(await server.join(carol, 's1', 'key')).toBe(false);
    expect(await server.join(dan, 's1', 'key')).toBe(false);
  });
});

// A share already gone: the real app counts a second delete as done since #370 (job
// share-delete-leftovers); the pretend server behind `npm run dev` matches it since job share-wording-leftovers.
describe('deleting a share that is already gone', () => {
  const dan = { uid: 'dan', name: 'Dan', photo: null };
  const listOf = (server: ReturnType<typeof memoryServer>['server']) =>
    new Promise<string[]>((done) => {
      const stop = server.watchMyShares(dan, (ids) => (stop(), done(ids)), () => {});
    });

  it('a second delete counts as done', async () => {
    const { server } = memoryServer();
    await server.createShare(dan, 's1', 'n1', 'key', '{}', 'dan-page');
    await server.deleteShare(dan, 's1');
    await expect(server.deleteShare(dan, 's1')).resolves.toBeUndefined();
    expect(await listOf(server)).toEqual([]);
  });

  it('takes it off the owner’s list when only the list entry is left (an earlier delete’s answer lost)', async () => {
    const { server, shares } = memoryServer();
    await server.createShare(dan, 's1', 'n1', 'key', '{}', 'dan-page');
    shares.delete('s1');
    expect(await listOf(server)).toEqual(['s1']);
    await server.deleteShare(dan, 's1');
    expect(await listOf(server)).toEqual([]);
  });

  it('still fails without a connection, and the list entry stays', async () => {
    const { server, control, shares } = memoryServer();
    await server.createShare(dan, 's1', 'n1', 'key', '{}', 'dan-page');
    shares.delete('s1');
    control.offline = true;
    await expect(server.deleteShare(dan, 's1')).rejects.toThrow('offline');
    control.offline = false;
    expect(await listOf(server)).toEqual(['s1']);
  });
});

// Whether a share is still there, as the real app asks it (database.ts stillThere; job share-delete-notes).
describe('asking whether a share is still there', () => {
  const dan = { uid: 'dan', name: 'Dan', photo: null };
  const carol = { uid: 'carol', name: 'Carol', photo: null };

  it('yes for its owner while it is there; no once it is gone, or for anyone else; fails without a connection', async () => {
    const { server, control } = memoryServer();
    await server.createShare(dan, 's1', 'n1', 'key', '{}', 'dan-page');
    await server.join(carol, 's1', 'key');
    expect(await server.stillThere(dan, 's1')).toBe(true);
    expect(await server.stillThere(carol, 's1')).toBe(false);
    control.offline = true;
    await expect(server.stillThere(dan, 's1')).rejects.toThrow('offline');
    control.offline = false;
    await server.deleteShare(dan, 's1');
    expect(await server.stillThere(dan, 's1')).toBe(false);
  });
});
