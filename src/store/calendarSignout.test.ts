import { describe, expect, it, vi } from 'vitest';
import type { CalEvent, Draft } from '../model/calendar';
import { calendar, calendarApi, canRetry, createCalendar as createWithAhead, DISCONNECTED, type CalendarApi } from './calendar';
import { GONE } from '../calendar/api';
import { personChanged } from '../sync/personChange';

// Signing out, or another person signing in, in the same tab (code review 2026-11-29, owner "go" 2026-11-30): nothing of
// the earlier person's calendar is shown to the next, and their Ctrl+Z / Ctrl+Y steps are never sent with the next
// person's access. Disconnect calendar waits for every change on its way, and nothing fetches by itself after it.

const createCalendar: typeof createWithAhead = (api, today, storage) => createWithAhead(api, today, storage, false);
const today = () => '2026-10-06';
const flush = () => new Promise((r) => setTimeout(r, 0));

const ev = (id: string, over: Partial<CalEvent> = {}): CalEvent => ({
  id,
  title: id,
  allDay: false,
  start: '2026-10-06T10:00',
  end: '2026-10-06T11:00',
  editable: true,
  link: 'https://calendar.google.com/',
  series: null,
  guests: [],
  timeZone: null,
  moved: false,
  ...over,
});

const rename = (title: string): Draft => ({ title, allDay: false, startDate: '2026-10-06', startTime: '10:00', endDate: '2026-10-06', endTime: '11:00', guests: [] });

/** A pretend Google: `who` is the person signed in; every call is listed, and `hold` makes changes wait for `release`. */
function google(events: CalEvent[]) {
  const calls: string[] = [];
  const g = {
    who: 'ann' as string | null,
    hold: false,
    /** The next held call fails as offline when let go. */
    offline: false,
    /** A delete finds the event already gone. */
    gone: false,
    /** Anyone else's calendar. */
    others: [] as CalEvent[],
    /** Fetches of the week wait until `letList`. */
    holdList: false,
    /** Disconnect's request waits until `letGo`. */
    holdDisconnect: false,
    disconnects: [] as (() => void)[],
    letGo() {
      g.disconnects.splice(0).forEach((r) => r());
    },
    lists: [] as (() => void)[],
    letList() {
      g.lists.splice(0).forEach((r) => r());
    },
    waiting: [] as (() => void)[],
    release() {
      g.waiting.splice(0).forEach((r) => r());
    },
  };
  const wait = async () => {
    if (!g.hold) return;
    const offline = g.offline;
    g.offline = false;
    await new Promise<void>((r) => g.waiting.push(r));
    if (offline) throw new TypeError('Failed to fetch');
  };
  const api: CalendarApi = {
    person: () => g.who,
    async list(from, to) {
      calls.push(`list ${g.who} ${from} ${to}`);
      const who = g.who;
      if (g.holdList) await new Promise<void>((r) => g.lists.push(r));
      return who === 'ann' ? events : g.others;
    },
    async listWide(from, to) {
      calls.push(`wide ${g.who} ${from} ${to}`);
      return { events: g.who === 'ann' ? events : g.others, covered: to };
    },
    async search(text) {
      calls.push(`search ${g.who} ${text}`);
      return events;
    },
    async get(id) {
      calls.push(`get ${g.who} ${id}`);
      await wait();
      return ev(id, { start: '2026-09-01T09:00', end: '2026-09-01T09:15', editable: false, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    },
    async create(body) {
      calls.push(`create ${g.who} ${body.summary}`);
      await wait();
      return 'new1';
    },
    async update(id, body) {
      calls.push(`update ${g.who} ${id} ${body.summary}`);
      await wait();
    },
    async remove(id) {
      calls.push(`remove ${g.who} ${id}`);
      await wait();
      return !g.gone;
    },
    async restore(id) {
      calls.push(`restore ${g.who} ${id}`);
      await wait();
    },
    async disconnect() {
      calls.push(`disconnect ${g.who}`);
      if (g.holdDisconnect) await new Promise<void>((r) => g.disconnects.push(r));
    },
  };
  return { api, calls, g };
}

const changes = (calls: string[]) => calls.filter((c) => /^(create|update|remove|restore|get) /.test(c));
const fetches = (calls: string[]) => calls.filter((c) => /^(list|wide|search) /.test(c));

describe('another person in the same tab (code review 2026-11-29)', () => {
  it('Ctrl+Z after the person changed never sends the earlier person’s undo, and the board gets the press', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    expect(cal.marks().undo).toBeGreaterThan(0);
    g.who = 'bob';
    // Nothing of Ann's is fetched or shown in between: the marks tell the shortcut there is nothing to undo here.
    expect(cal.marks()).toEqual({ undo: 0, redo: 0 });
    calls.length = 0;
    await cal.undoLast();
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('Ctrl+Y after the person changed never sends the earlier person’s redo', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    await cal.undoLast();
    await cal.settled();
    expect(cal.marks().redo).toBeGreaterThan(0);
    g.who = 'bob';
    calls.length = 0;
    await cal.redo();
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('Ctrl+Z with the person changed shows the new person’s week, not the earlier one’s', async () => {
    const { api, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    g.who = 'bob';
    await cal.undoLast();
    await cal.settled();
    expect(cal.get().events).toEqual([]);
    expect(cal.get().done).toBeNull();
  });

  it('forgetPerson (a sign-out or another sign-in) drops the events, search, message and every undo and redo step', async () => {
    const { api, calls } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    cal.openSearch();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    expect(cal.get().done?.text).toBe('Event saved');
    cal.forgetPerson();
    expect(cal.get()).toMatchObject({ events: null, loaded: [], done: null, search: null, loading: false, note: null });
    expect(cal.marks()).toEqual({ undo: 0, redo: 0 });
    calls.length = 0;
    await cal.undoLast();
    await cal.redo();
    await cal.undo();
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('a change still on its way when the person goes shows no message and fetches nothing for whoever is next', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createWithAhead(api, today);
    await cal.open();
    await flush();
    g.hold = true;
    await cal.save(cal.get().events![0], rename('Renamed'));
    cal.forgetPerson();
    g.who = 'bob';
    calls.length = 0;
    g.release();
    await cal.settled();
    await flush();
    expect(cal.get().done).toBeNull();
    expect(cal.get().events).toBeNull();
    expect(fetches(calls)).toEqual([]);
    expect(cal.marks()).toEqual({ undo: 0, redo: 0 });
  });

  it('an undo already on its way when the person goes shows no message and fetches nothing afterwards', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    g.hold = true;
    const undoing = cal.undoLast();
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    cal.forgetPerson();
    g.who = 'bob';
    calls.length = 0;
    g.release();
    await undoing;
    await cal.settled();
    expect(cal.get().done).toBeNull();
    expect(fetches(calls)).toEqual([]);
    expect(cal.marks()).toEqual({ undo: 0, redo: 0 });
  });

  it('the message’s Undo after the person changed never sends the earlier person’s undo', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    expect(cal.get().done?.undo).toBeTruthy();
    g.who = 'bob';
    calls.length = 0;
    await cal.undo();
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('the earlier person’s undo failing after they went doesn’t stop the next person’s Ctrl+Z', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    g.hold = true;
    g.offline = true;
    const annUndo = cal.undoLast();
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    cal.forgetPerson();
    g.who = 'bob';
    g.others = [ev('bobs')];
    g.hold = false;
    await cal.open();
    await cal.save(cal.get().events![0], rename('Bob’s'));
    await cal.settled();
    calls.length = 0;
    const bobUndo = cal.undoLast();
    g.release();
    await annUndo;
    await bobUndo;
    expect(changes(calls)).toEqual(['update bob bobs bobs']);
  });

  it('the app saying the person changed (a sign-out or another sign-in) makes the calendar forget everything', () => {
    const spy = vi.spyOn(calendar, 'forgetPerson');
    personChanged();
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('“All events” part-way when the person goes sends none of its later calls to Google', async () => {
    const { api, calls, g } = google([ev('s1', { series: 'S', start: '2026-10-06T09:00', end: '2026-10-06T09:15' })]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.hold = true;
    const saving = cal.save(cal.get().events![0], { ...rename('Stand-up'), startTime: '09:00', endTime: '09:15' }, { all: true });
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    expect(changes(calls)).toEqual(['get ann S']);
    cal.forgetPerson();
    g.who = 'bob';
    g.hold = false;
    calls.length = 0;
    g.release();
    await saving;
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('a step of the earlier person’s, once they went, sends nothing even when run directly (every call is checked)', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    const undo = cal.get().done!.undo!;
    g.who = 'bob';
    calls.length = 0;
    await undo();
    await cal.settled();
    expect(changes(calls)).toEqual([]);
  });

  it('a late answer of the earlier person’s doesn’t blank the next person’s week', async () => {
    const { api, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.hold = true;
    await cal.save(cal.get().events![0], rename('Renamed'));
    cal.forgetPerson();
    g.who = 'bob';
    g.others = [ev('bobs')];
    g.holdList = true;
    const opening = cal.open();
    await vi.waitFor(() => expect(g.lists.length).toBe(1));
    g.release();
    await flush();
    g.letList();
    await opening;
    await cal.settled();
    expect(cal.get().events?.map((e) => e.id)).toEqual(['bobs']);
  });

  it('the panel showing again (recheck) after the person changed fetches the new person’s week, dropping the earlier one’s', async () => {
    const { api, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    expect(cal.get().events?.map((e) => e.id)).toEqual(['mine']);
    g.who = 'bob';
    const checking = cal.recheck();
    expect(cal.get().events).toBeNull();
    await checking;
    expect(cal.get().events).toEqual([]);
  });

  it('forgetting with the next person already signed in counts them as seen: a recheck fetches nothing more', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.who = 'bob';
    g.others = [ev('bobs')];
    calls.length = 0;
    cal.forgetPerson();
    await cal.recheck();
    expect(calls).toEqual([]);
  });

  it('recheck with the same person changes nothing and fetches nothing', async () => {
    const { api, calls } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    calls.length = 0;
    await cal.recheck();
    expect(calls).toEqual([]);
    expect(cal.get().events?.map((e) => e.id)).toEqual(['mine']);
  });
});

describe('Disconnect calendar waits for every change on its way (code review 2026-11-29)', () => {
  it('waits for a Ctrl+Z still on its way to Google, and nothing is fetched after it', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    g.hold = true;
    const undoing = cal.undoLast();
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    const going = cal.disconnect();
    await flush();
    expect(calls).not.toContain('disconnect ann');
    calls.length = 0;
    g.release();
    await going;
    await undoing;
    await cal.settled();
    await flush();
    expect(calls).toContain('disconnect ann');
    expect(calls.slice(calls.indexOf('disconnect ann') + 1).filter((c) => /^(list|wide|search) /.test(c))).toEqual([]);
    expect(cal.get()).toMatchObject({ note: DISCONNECTED, needsAccess: true, events: null });
  });

  it('the earlier person’s Disconnect still at the helper when the next signs in leaves the next person’s calendar as it is', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.holdDisconnect = true;
    const going = cal.disconnect();
    await vi.waitFor(() => expect(calls).toContain('disconnect ann'));
    cal.forgetPerson();
    g.who = 'bob';
    g.others = [ev('bobs')];
    await cal.open();
    g.letGo();
    await going;
    await cal.settled();
    expect(cal.get()).toMatchObject({ note: null, needsAccess: false });
    expect(cal.get().events?.map((e) => e.id)).toEqual(['bobs']);
  });

  it('the person going while it waits disconnects no one: never the next person’s calendar', async () => {
    const { api, calls, g } = google([ev('mine')]);
    const cal = createCalendar(api, today);
    await cal.open();
    await cal.save(cal.get().events![0], rename('Renamed'));
    await cal.settled();
    g.hold = true;
    const undoing = cal.undoLast();
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    const going = cal.disconnect();
    cal.forgetPerson();
    g.who = 'bob';
    g.release();
    await going;
    await undoing;
    expect(calls.filter((c) => c.startsWith('disconnect'))).toEqual([]);
  });

  it('waits for “All events in the series” still on its way, and nothing is fetched after it', async () => {
    const { api, calls, g } = google([ev('s1', { series: 'S', start: '2026-10-06T09:00', end: '2026-10-06T09:15' })]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.hold = true;
    const saving = cal.save(cal.get().events![0], { ...rename('Stand-up'), startTime: '09:00', endTime: '09:15' }, { all: true });
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    const going = cal.disconnect();
    await flush();
    expect(calls).not.toContain('disconnect ann');
    g.hold = false;
    g.release();
    await going;
    expect(await saving).toBeNull();
    await cal.settled();
    await flush();
    const after = calls.slice(calls.indexOf('disconnect ann') + 1);
    expect(after.filter((c) => /^(list|wide|search) /.test(c))).toEqual([]);
    expect(cal.get()).toMatchObject({ note: DISCONNECTED, events: null, done: null });
  });

  it('waits for a series delete still on its way, and for the fetch after it when the series was already gone', async () => {
    const { api, calls, g } = google([ev('s1', { series: 'S' })]);
    const cal = createCalendar(api, today);
    await cal.open();
    g.hold = true;
    g.gone = true;
    const removing = cal.remove('s1', { all: true });
    await vi.waitFor(() => expect(g.waiting.length).toBe(1));
    const going = cal.disconnect();
    calls.length = 0;
    g.hold = false;
    g.release();
    await going;
    await removing;
    await cal.settled();
    await flush();
    expect(calls.at(-1)).toBe('disconnect ann');
  });
});

describe('a fetch of several pages stops when the person goes or the calendar is disconnected (code review 2026-11-29)', () => {
  /** Google's answers, one page each, with more to come; the first page waits until `go`. */
  function paged() {
    const g = { who: 'ann' as string | null, tokens: 0, fetched: 0, go: () => {} };
    const gate = new Promise<void>((r) => (g.go = r));
    const fetchFn = vi.fn(async () => {
      g.fetched++;
      if (g.fetched === 1) await gate;
      return new Response(JSON.stringify({ items: [], nextPageToken: `p${g.fetched}` }), { status: 200 });
    });
    const api = calendarApi(
      { base: '', token: async () => (g.tokens++, 't'), forget() {}, person: () => g.who, disconnect: async () => {} },
      fetchFn as unknown as typeof fetch,
    );
    return { api, g };
  }

  for (const how of ['another person signs in', 'it is disconnected'] as const) {
    it(`no page after the first is asked for (so no access is asked for) once ${how}`, async () => {
      const { api, g } = paged();
      const wide = api.listWide('2026-09-01', '2026-12-01');
      await vi.waitFor(() => expect(g.fetched).toBe(1));
      if (how === 'another person signs in') g.who = 'bob';
      else await api.disconnect!();
      g.go();
      await expect(wide).rejects.toThrow();
      expect(g.fetched).toBe(1);
      expect(g.tokens).toBe(1);
    });
  }

  it('a Disconnect that failed doesn’t stop a fetch: it pages on', async () => {
    const { api, g } = paged();
    const failing = calendarApi(
      { base: '', token: async () => 't', forget() {}, person: () => g.who, disconnect: async () => Promise.reject(new Error('helper down')) },
      (async () => {
        g.fetched++;
        if (g.fetched === 1) await new Promise<void>((r) => (g.go = r));
        return new Response(JSON.stringify({ items: [], nextPageToken: `p${g.fetched}` }), { status: 200 });
      }) as unknown as typeof fetch,
    );
    void api;
    const wide = failing.listWide('2026-09-01', '2026-12-01');
    await vi.waitFor(() => expect(g.fetched).toBe(1));
    await expect(failing.disconnect!()).rejects.toThrow();
    g.go();
    await wide;
    expect(g.fetched).toBeGreaterThan(1);
  });

  it('a person not known when it starts but signed in once its access came, then signing out, stops it', async () => {
    const g = { who: undefined as string | null | undefined, fetched: 0, go: () => {} };
    const api = calendarApi(
      { base: '', token: async () => ((g.who ??= 'ann'), 't'), forget() {}, person: () => g.who ?? undefined },
      (async () => {
        g.fetched++;
        if (g.fetched === 1) await new Promise<void>((r) => (g.go = r));
        return new Response(JSON.stringify({ items: [], nextPageToken: `p${g.fetched}` }), { status: 200 });
      }) as unknown as typeof fetch,
    );
    const wide = api.listWide('2026-09-01', '2026-12-01');
    await vi.waitFor(() => expect(g.fetched).toBe(1));
    g.who = null;
    g.go();
    await expect(wide).rejects.toThrow(GONE);
    expect(g.fetched).toBe(1);
  });

  it('a refusal because the person went is never offered again (no Try again, nothing held back)', () => {
    expect(canRetry(new Error(GONE))).toBe(false);
  });

  it('with the same person and no Disconnect it pages on as before', async () => {
    const { api, g } = paged();
    const wide = api.listWide('2026-09-01', '2026-12-01');
    g.go();
    await wide;
    expect(g.fetched).toBeGreaterThan(1);
  });

  it('a person not known yet when it starts (Google’s sign-in code still loading) is no change: it pages on', async () => {
    const { api, g } = paged();
    g.who = undefined as unknown as null;
    const wide = api.listWide('2026-09-01', '2026-12-01');
    await vi.waitFor(() => expect(g.fetched).toBe(1));
    g.who = 'ann';
    g.go();
    await wide;
    expect(g.fetched).toBeGreaterThan(1);
  });
});
