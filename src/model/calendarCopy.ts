// The copy of calendar events kept on this device so the calendar shows at once, even in a new session
// (owner decision, 2027-01-02). Only ever shown first: Google is asked each time and what it says wins.
// One person's; removed on sign-out, another person signing in, Disconnect calendar and a lost connection.
import type { CalEvent } from './calendar';
import { BOARD_KEY } from './persist';

export const COPY_KEY = 'note-board:calendar-events';
/** The most characters kept, so the copy never crowds out the boards, which share this storage. */
export const COPY_LIMIT = 150_000;
/** Characters left free for the boards (or twice their saved size if more), as the AI labels do (store/aiLabels.ts). */
const BOARDS_ROOM = 1_000_000;

type Kept = (Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'removeItem'>>) | null;
/** A fetched week or month: its key in the store, and its events. */
export type KeptRange = { key: string; events: CalEvent[] };

export function dropCopy(storage: () => Kept) {
  try {
    storage()?.removeItem?.(COPY_KEY);
  } catch {
    // Blocked: nothing was kept.
  }
}

/** Keeps `ranges` (nearest first) for `user`, leaving out the farthest ones that don't fit. */
export function writeCopy(storage: () => Kept, user: string, ranges: KeptRange[], limit = COPY_LIMIT) {
  const events = new Map<string, CalEvent>();
  const kept: [string, string[]][] = [];
  let size = 0;
  for (const r of ranges) {
    const fresh = r.events.filter((e) => !events.has(e.id));
    size += JSON.stringify(fresh).length + r.key.length + r.events.reduce((n, e) => n + e.id.length + 3, 0);
    if (size > limit) break;
    for (const e of fresh) events.set(e.id, e);
    kept.push([r.key, r.events.map((e) => e.id)]);
  }
  try {
    const s = storage();
    if (!s) return;
    const text = JSON.stringify({ v: 1, user, ranges: kept, events: [...events.values()] });
    // A test write that size, removed at once: storage doesn't say how much is free.
    const probe = `${COPY_KEY}:room`;
    try {
      s.setItem(probe, 'x'.repeat(text.length + Math.max(BOARDS_ROOM, 2 * (s.getItem(BOARD_KEY)?.length ?? 0))));
    } finally {
      s.removeItem?.(probe);
    }
    s.setItem(COPY_KEY, text);
  } catch {
    // Full or blocked: better no copy than an old one.
    dropCopy(storage);
  }
}

const isText = (x: unknown) => typeof x === 'string';
function isEvent(x: unknown): x is CalEvent {
  const e = x as CalEvent | null;
  return (
    typeof e === 'object' && e !== null && [e.id, e.title, e.start, e.end, e.link].every(isText) && e.link.startsWith('https://') &&
    typeof e.allDay === 'boolean' && typeof e.editable === 'boolean' && Array.isArray(e.guests) && e.guests.every((g) => typeof g === 'object' && g !== null)
  );
}

/** The ranges kept for `user`; anything else (another person's, unreadable) gives none and is dropped. */
export function readCopy(storage: () => Kept, user: string): KeptRange[] {
  try {
    const raw = storage()?.getItem(COPY_KEY);
    if (!raw) return [];
    const copy = JSON.parse(raw) as { v?: unknown; user?: unknown; ranges?: unknown; events?: unknown } | null;
    if (copy?.v === 1 && copy.user === user && Array.isArray(copy.events) && Array.isArray(copy.ranges)) {
      const byId = new Map(copy.events.filter(isEvent).map((e) => [e.id, e]));
      return (copy.ranges as [string, string[]][]).map(([key, ids]) => ({ key, events: ids.flatMap((id) => byId.get(id) ?? []) }));
    }
  } catch {
    // Not what was written: dropped below.
  }
  dropCopy(storage);
  return [];
}

/** At sign-in or sign-out: only the signed-in person's copy may stay. */
export const dropCopyUnlessFor = (storage: () => Kept, user: string | null) => void (user === null ? dropCopy(storage) : readCopy(storage, user));
