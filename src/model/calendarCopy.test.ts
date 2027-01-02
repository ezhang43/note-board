import { describe, expect, it } from 'vitest';
import type { CalEvent } from './calendar';
import { COPY_KEY, dropCopyUnlessFor, readCopy, writeCopy } from './calendarCopy';

// The copy of events kept on this device (owner decision, 2027-01-02).
const ev = (id: string): CalEvent => ({ id, title: id, allDay: false, start: '2026-10-06T10:00', end: '2026-10-06T11:00', editable: true, link: 'https://calendar.google.com/', series: null, guests: [], timeZone: null, moved: false });
const box = () => {
  const map = new Map<string, string>();
  const s = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
  return { map, storage: () => s };
};
const ranges = [{ key: 'week 2026-10-04', events: [ev('a'), ev('b')] }, { key: 'week 2026-10-11', events: [ev('b')] }];

describe('the kept copy of events', () => {
  it('reads back what was written, for the same person', () => {
    const { storage } = box();
    writeCopy(storage, 'me', ranges);
    expect(readCopy(storage, 'me')).toEqual(ranges);
  });
  it('is removed for another person, on sign-out, or when unreadable', () => {
    for (const drop of [(s: ReturnType<typeof box>['storage']) => readCopy(s, 'you'), (s: ReturnType<typeof box>['storage']) => dropCopyUnlessFor(s, null), (s: ReturnType<typeof box>['storage']) => dropCopyUnlessFor(s, 'you')]) {
      const { map, storage } = box();
      writeCopy(storage, 'me', ranges);
      drop(storage);
      expect(map.has(COPY_KEY)).toBe(false);
    }
    const { map, storage } = box();
    map.set(COPY_KEY, '{oops');
    expect(readCopy(storage, 'me')).toEqual([]);
    expect(map.has(COPY_KEY)).toBe(false);
  });
  it('stays for the same person signing in', () => {
    const { storage } = box();
    writeCopy(storage, 'me', ranges);
    dropCopyUnlessFor(storage, 'me');
    expect(readCopy(storage, 'me')).toEqual(ranges);
  });
  it('leaves out the farthest ranges rather than grow without limit', () => {
    const { storage } = box();
    writeCopy(storage, 'me', [ranges[0], { key: 'week 2026-10-11', events: [ev('c')] }], 600);
    expect(readCopy(storage, 'me').map((r) => r.key)).toEqual(['week 2026-10-04']);
  });
  it('is not kept when it would take the room the boards need to save', () => {
    const map = new Map<string, string>();
    const storage = () => ({
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (v.length > 500_000) throw new Error('full');
        map.set(k, v);
      },
      removeItem: (k: string) => void map.delete(k),
    });
    writeCopy(storage, 'me', ranges);
    expect(map.size).toBe(0);
  });
});
