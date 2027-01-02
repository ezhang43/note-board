import { describe, expect, it } from 'vitest';
import { NoAccess, type CalEvent } from '../model/calendar';
import { CalendarApiError, calendarApi, createCalendar, SAVED_ONLY, type CalendarApi, type CalendarSource } from './calendar';
import { accountKeys } from './account';

// The calendar opens with its events already there (owner request, 2027-01-02): fetched quietly as the app
// opens, and kept between opens, then refreshed.

const ev = (id: string): CalEvent => ({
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
});
const today = () => '2026-10-06';

function fake() {
  const calls: string[] = [];
  const held: (() => void)[] = [];
  const state = { events: [ev('a')], hold: false, quiet: true, person: 'me' };
  const wait = () => (state.hold ? new Promise<void>((done) => held.push(done)) : Promise.resolve());
  const api = {
    person: () => state.person,
    async list() {
      calls.push('list');
      const events = state.events;
      await wait();
      return events;
    },
    async listWide(_from: string, to: string) {
      calls.push('wide');
      await wait();
      return { events: state.events, covered: to };
    },
    async listQuiet(_from: string, to: string) {
      calls.push('quiet');
      if (!state.quiet) return null;
      const events = state.events;
      await wait();
      return { events, covered: to, person: state.person };
    },
  } as unknown as CalendarApi;
  const release = (n = held.length) => held.splice(0, n).forEach((done) => done());
  return { api, calls, state, release };
}
const tickOnce = () => new Promise((done) => setTimeout(done));
const ids = (events: CalEvent[] | null) => events?.map((e) => e.id);

const box = () => {
  const map = new Map<string, string>();
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
};
/** The storage of a device the calendar was opened on before, holding `events`. */
async function used(events = [ev('a')]) {
  const storage = box();
  const before = fake();
  before.state.events = events;
  await createCalendar(before.api, today, storage, false).open();
  await tickOnce();
  return storage;
}

describe('fetching before the calendar is opened', () => {
  it('does not ask at all on a device the calendar was never opened on', async () => {
    const { api, calls } = fake();
    await createCalendar(api, today, box()).warm();
    expect(calls).toEqual([]);
  });

  it('has the events there as soon as the panel opens', async () => {
    const { api, state } = fake();
    const cal = createCalendar(api, today, await used());
    await cal.warm();
    state.hold = true;
    void cal.open();
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().loading).toBe(false);
  });

  it('shows them as soon as they land when the panel was opened meanwhile', async () => {
    const { api, state, release } = fake();
    const cal = createCalendar(api, today, await used([]), false);
    state.hold = true;
    const warming = cal.warm();
    state.hold = false;
    let listed = () => {};
    api.list = () => new Promise<CalEvent[]>((done) => (listed = () => done(state.events)));
    const opening = cal.open();
    release();
    await warming;
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().loading).toBe(false);
    listed();
    await opening;
  });

  it('does nothing when there is no access without Google’s window', async () => {
    const { api, state, calls } = fake();
    state.quiet = false;
    const cal = createCalendar(api, today, await used([]));
    await cal.warm();
    expect(calls).toEqual(['quiet']);
    expect(cal.get().note).toBeNull();
  });

  it('keeps nothing that belongs to a person who has since signed out', async () => {
    const { api, state, release } = fake();
    const cal = createCalendar(api, today, await used([]));
    state.hold = true;
    const warming = cal.warm();
    await tickOnce();
    cal.forgetPerson();
    state.person = 'you';
    release();
    await warming;
    state.events = [ev('b')];
    void cal.open();
    expect(cal.get().events).toBeNull();
  });
});

describe('opening the calendar again', () => {
  it('shows what it showed before at once, then what Google has now', async () => {
    const { api, state, release } = fake();
    const cal = createCalendar(api, today, null, false);
    await cal.open();
    state.events = [ev('b')];
    state.hold = true;
    const again = cal.open();
    expect(ids(cal.get().events)).toEqual(['a']);
    release();
    await again;
    expect(ids(cal.get().events)).toEqual(['b']);
  });

  it('fetches the weeks around it afresh too', async () => {
    const { api, calls } = fake();
    const cal = createCalendar(api, today, null);
    await cal.open();
    await tickOnce();
    calls.length = 0;
    await cal.open();
    await tickOnce();
    expect(calls).toEqual(['list', 'wide']);
  });

  it('asks Google for a week not refreshed since, when scrolled to it', async () => {
    const { api, calls } = fake();
    const cal = createCalendar(api, today, null, false);
    await cal.open();
    await cal.scrolledTo('2026-10-13');
    await cal.open();
    calls.length = 0;
    await cal.scrolledTo('2026-10-13');
    expect(calls).toEqual(['list']);
  });
});

describe('the quiet fetch', () => {
  const source = (quiet: string | null, asked: string[]): CalendarSource => ({
    base: 'https://x',
    token: async () => {
      asked.push('token');
      return 'window';
    },
    quietToken: async () => quiet,
    forget: () => {},
    person: () => 'me',
  });

  it('never asks for access that could open Google’s window', async () => {
    const asked: string[] = [];
    const sent: string[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      sent.push((init.headers as Record<string, string>).Authorization);
      return new Response(JSON.stringify({ items: [] }));
    }) as unknown as typeof fetch;
    expect(await calendarApi(source(null, asked), fetchFn).listQuiet!('2026-10-04', '2026-10-11')).toBeNull();
    expect(sent).toEqual([]);
    expect(await calendarApi(source('kept', asked), fetchFn).listQuiet!('2026-10-04', '2026-10-11')).toEqual({ events: [], covered: '2026-10-11', person: 'me' });
    expect(sent).toEqual(['Bearer kept']);
    expect(asked).toEqual([]);
  });
});

describe('in a new session, from the copy kept on this device (owner decision, 2027-01-02)', () => {
  /** One session that saw `a`, then a new one where Google now has `events` and answers only when released. */
  async function later(events: CalEvent[], change: Partial<CalendarApi> = {}) {
    const storage = box();
    const first = createCalendar(fake().api, today, storage, false);
    await first.open();
    await tickOnce();
    const next = fake();
    next.state.events = events;
    next.state.hold = true;
    const cal = createCalendar(Object.assign(next.api, change), today, storage, false);
    return { ...next, cal, storage };
  }

  it('shows the kept events at once, not to be changed until Google has answered', async () => {
    const { cal, release, calls } = await later([ev('a')]);
    const opening = cal.open();
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().sending).toEqual(['a']);
    expect(await cal.remove('a')).not.toBeNull();
    release();
    await opening;
    expect(cal.get().sending).toEqual([]);
    expect(calls).toEqual(['list']);
  });

  it('then shows an event changed in Google since', async () => {
    const { cal, release } = await later([{ ...ev('a'), title: 'Moved', start: '2026-10-07T10:00', end: '2026-10-07T11:00' }]);
    const opening = cal.open();
    release();
    await opening;
    expect(cal.get().events?.map((e) => [e.title, e.start])).toEqual([['Moved', '2026-10-07T10:00']]);
  });

  it('then drops an event deleted in Google since, in the copy too', async () => {
    const { cal, release, storage } = await later([]);
    const opening = cal.open();
    release();
    await opening;
    await tickOnce();
    expect(ids(cal.get().events)).toEqual([]);
    expect([...storage.map.values()].join()).not.toContain('"id":"a"');
  });

  it('keeps showing them, and says so, when Google can’t be reached', async () => {
    const { cal } = await later([ev('a')], {
      list: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await cal.open();
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().note).toBe(SAVED_ONLY);
    expect(cal.get().loading).toBe(false);
  });

  it('drops them, and the copy, when the calendar was disconnected elsewhere', async () => {
    const { cal, storage } = await later([ev('a')], { listQuiet: async () => 'disconnected' });
    await cal.warm();
    expect(storage.map.size).toBe(0);
    expect(cal.get().events).toBeNull();
  });

  it('never shows another person’s copy', async () => {
    const { cal, state } = await later([ev('a')]);
    state.person = 'you';
    void cal.open();
    expect(cal.get().events).toBeNull();
  });

  it('keeps an old copy locked in every view until Google has answered for that view', async () => {
    const storage = box();
    const first = createCalendar(fake().api, today, storage, false);
    await first.open();
    await first.setView('month');
    await tickOnce();
    const next = fake();
    const cal = createCalendar(next.api, today, storage, false);
    await cal.open();
    expect(cal.get().sending).toEqual([]);
    next.state.hold = true;
    void cal.setView('month');
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().sending).toEqual(['a']);
  });

  it('does not unlock the copy because another event was changed', async () => {
    const { cal } = await later([ev('a')], {
      list: async () => {
        throw new TypeError('Failed to fetch');
      },
      create: async () => {
        throw new TypeError('Failed to fetch');
      },
    });
    await cal.open();
    await cal.save(null, { title: 'new', allDay: false, startDate: '2026-10-06', startTime: '12:00', endDate: '2026-10-06', endTime: '13:00', guests: [] });
    await cal.settled();
    expect(cal.get().sending).toEqual(['a']);
  });

  it('locks what was fetched earlier in the session while it is fetched again', async () => {
    const { api, state } = fake();
    const cal = createCalendar(api, today, null, false);
    await cal.open();
    state.hold = true;
    void cal.open();
    expect(cal.get().sending).toEqual(['a']);
  });

  it('keeps showing what it has when it goes offline after fetching', async () => {
    const { api } = fake();
    let online = true;
    const list = api.list;
    api.list = (from, to) => (online ? list(from, to) : Promise.reject(new TypeError('Failed to fetch')));
    const cal = createCalendar(api, today, null, false);
    await cal.open();
    online = false;
    await cal.open();
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().note).toBe(SAVED_ONLY);
  });

  it('drops the copy when opening finds there is no access', async () => {
    const { cal, storage } = await later([ev('a')], {
      list: async () => {
        throw new NoAccess('window', true);
      },
    });
    await cal.open();
    expect(storage.map.size).toBe(0);
    expect(cal.get().events).toBeNull();
    expect(cal.get().needsAccess).toBe(true);
  });

  it('does not stay on Loading when the disconnect is found while the panel is opening', async () => {
    let answer = () => {};
    const { cal } = await later([ev('a')], { listQuiet: () => new Promise((done) => (answer = () => done('disconnected'))), list: () => new Promise(() => {}) });
    const warming = cal.warm();
    await tickOnce();
    void cal.open();
    answer();
    await warming;
    expect(cal.get().events).toBeNull();
    expect(cal.get().loading).toBe(true);
    expect(cal.get().note).toBeNull();
  });
});

describe('deleting the account', () => {
  it('removes the copy of events', () => {
    expect(accountKeys(['note-board:calendar-events'], 'me', [], null)).toEqual(['note-board:calendar-events']);
  });
});

describe('found by the independent check (2027-01-02)', () => {
  /** A device that saw `a`, and a new session whose listing fails with `error`. */
  async function failing(error: unknown, change: Partial<CalendarApi> = {}) {
    const storage = await used();
    const next = fake();
    const cal = createCalendar(
      Object.assign(next.api, {
        list: async () => {
          throw error;
        },
        ...change,
      }),
      today,
      storage,
      false,
    );
    await cal.open();
    return { cal, storage };
  }

  it('keeps the saved events when Google’s window is only blocked, with Connect', async () => {
    const { cal, storage } = await failing(new NoAccess('window'));
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(cal.get().needsAccess).toBe(true);
    expect(cal.get().sending).toEqual(['a']);
    expect(storage.map.size).toBe(1);
  });

  it.each([
    ['the helper no longer has the connection', new NoAccess('window', true)],
    ['access was refused', new NoAccess('refused')],
    ['Google turns the kept token down', new CalendarApiError(401)],
    ['Google forbids it', new CalendarApiError(403)],
  ])('drops them and the copy when %s', async (_, error) => {
    const { cal, storage } = await failing(error);
    expect(cal.get().events).toBeNull();
    expect(storage.map.size).toBe(0);
  });

  it('keeps them through a rate limit', async () => {
    const { cal, storage } = await failing(new CalendarApiError(403, 'rateLimitExceeded'));
    expect(ids(cal.get().events)).toEqual(['a']);
    expect(storage.map.size).toBe(1);
  });

  it('drops the copy when the fetch made as the app opens is turned down', async () => {
    const storage = await used();
    const next = fake();
    next.api.listQuiet = async () => {
      throw new CalendarApiError(401);
    };
    await createCalendar(next.api, today, storage, false).warm();
    expect(storage.map.size).toBe(0);
  });

  it('never unlocks old events with an answer asked for before the panel was reopened', async () => {
    const { api, state, release } = fake();
    const cal = createCalendar(api, today, null, false);
    await cal.open();
    state.hold = true;
    void cal.load();
    void cal.open();
    // Only the listing asked for before the reopen is answered.
    release(1);
    await tickOnce();
    expect(cal.get().sending).toEqual(['a']);
  });

  it('saves the newest form of an event that two kept ranges hold', async () => {
    const storage = await used();
    const next = fake();
    next.state.events = [{ ...ev('a'), title: 'new' }];
    const cal = createCalendar(next.api, today, storage, false);
    await cal.setView('month');
    await cal.open();
    await tickOnce();
    expect([...storage.map.values()].join()).toContain('"title":"new"');
  });
});
