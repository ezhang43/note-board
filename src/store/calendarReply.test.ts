import { describe, expect, it } from 'vitest';
import type { CalEvent, EventBody } from '../model/calendar';
import { myReply, type Reply } from '../model/calendarReply';
import { CalendarApiError, createCalendar, EVENT_NOT_ANSWERED, SAVE_FAILED, SERIES_NOT_INVITED, UNDO_PART, type CalendarApi } from './calendar';

// Answering an invite from its card (owner request, 2027-01-02): shown at once, Google told in the background, the
// organizer always told; Undo puts the earlier answer back.

const today = () => '2026-10-06';
type Status = Reply | 'needsAction';
const invite = (id: string, status: Status = 'needsAction', over: Partial<CalEvent> = {}): CalEvent => ({
  id,
  title: id,
  allDay: false,
  start: '2026-10-06T10:00',
  end: '2026-10-06T11:00',
  editable: false,
  link: 'https://calendar.google.com/',
  series: null,
  guests: [
    { email: 'pat@example.com', organizer: true, responseStatus: 'accepted' },
    { email: 'me@example.com', self: true, responseStatus: status },
  ],
  timeZone: null,
  moved: false,
  answer: status === 'accepted' ? 'going' : status === 'declined' ? 'declined' : 'unsure',
  meeting: true,
  invite: true,
  ...over,
});

/**
 * A pretend Google: `refuse` is the ids it refuses, `down` no network, `gate` holds its answers back. An event answered on
 * its own (`alone`, or answered here) keeps its own answer when the series is answered, as at Google.
 */
function google(events: CalEvent[], series: CalEvent | null = null) {
  const sent: string[] = [];
  const g = { sent, refuse: [] as string[], down: false, gate: Promise.resolve() as Promise<unknown>, master: series, alone: new Set<string>() };
  const api: CalendarApi = {
    list: async () => events,
    listWide: async (_from, to) => ({ events, covered: to }),
    search: async () => [],
    async get(id) {
      sent.push(`get ${id}`);
      if (g.down) throw new TypeError('Failed to fetch');
      const one = events.find((e) => e.id === id);
      if (one) return one;
      if (!g.master) throw new CalendarApiError(404);
      return g.master;
    },
    create: async () => null,
    async update(id, body: Partial<EventBody>, notify) {
      const mine = body.attendees?.[0];
      sent.push(`${id} ${mine?.responseStatus}${notify ? ' (organizer told)' : ''}`);
      // Never anything but the person's own entry.
      expect(Object.keys(body).sort()).toEqual(['attendees', 'attendeesOmitted']);
      expect(body.attendees).toHaveLength(1);
      await g.gate;
      if (g.down) throw new TypeError('Failed to fetch');
      if (g.refuse.includes(id)) throw new CalendarApiError(403);
      const status = mine!.responseStatus as Status;
      if (events.some((e) => e.id === id)) g.alone.add(id);
      else if (g.master) g.master = { ...g.master, guests: invite(id, status).guests };
      events = events.map((e) => (e.id === id || (e.series === id && !g.alone.has(e.id)) ? { ...e, ...invite(e.id, status, { series: e.series, moved: e.moved, start: e.start, end: e.end }) } : e));
    },
    remove: async () => true,
    restore: async () => {},
  };
  return { api, g };
}
async function open(events: CalEvent[], series: CalEvent | null = null) {
  const { api, g } = google(events, series);
  const cal = createCalendar(api, today, null, false);
  await cal.open();
  const reply = (id: string) => myReply(cal.get().events!.find((e) => e.id === id)!);
  return { cal, g, reply };
}

describe('answering a one-off invite', () => {
  it('shows at once, tells Google and the organizer, then says what was answered', async () => {
    const { cal, g, reply } = await open([invite('a')]);
    let let_go = () => {};
    g.gate = new Promise<void>((done) => (let_go = done));
    expect(await cal.answer('a', 'accepted')).toBeNull();
    expect(reply('a')).toBe('accepted');
    expect(cal.get().events![0].answer).toBe('going');
    expect(cal.get().sending).toEqual(['a']);
    expect(cal.get().done).toBeNull();
    // Not answered again while the first is on its way.
    expect(await cal.answer('a', 'declined')).toBe(SAVE_FAILED);
    let_go();
    await cal.settled();
    expect(g.sent).toEqual(['a accepted (organizer told)']);
    expect(cal.get().done?.text).toBe('You replied Yes');
    expect(cal.get().sending).toEqual([]);
  });

  it('an answer can be changed; the one already given sends nothing', async () => {
    const { cal, g, reply } = await open([invite('a', 'accepted')]);
    expect(await cal.answer('a', 'accepted')).toBeNull();
    expect(g.sent).toEqual([]);
    await cal.answer('a', 'tentative');
    await cal.settled();
    expect(cal.get().done?.text).toBe('You replied Maybe');
    await cal.answer('a', 'declined');
    await cal.settled();
    expect(cal.get().done?.text).toBe('You replied No');
    expect(reply('a')).toBe('declined');
    expect(g.sent).toEqual(['a tentative (organizer told)', 'a declined (organizer told)']);
  });

  it('if Google refuses, or there is no network, the old answer comes back and the message says so, with no Undo', async () => {
    const { cal, g, reply } = await open([invite('a', 'tentative')]);
    g.refuse = ['a'];
    await cal.answer('a', 'declined');
    expect(reply('a')).toBe('declined');
    await cal.settled();
    expect(reply('a')).toBe('tentative');
    expect(cal.get().done).toMatchObject({ text: SAVE_FAILED, undo: null });
    g.refuse = [];
    g.down = true;
    await cal.answer('a', 'accepted');
    await cal.settled();
    expect(reply('a')).toBe('tentative');
  });

  it('Undo and Ctrl+Z put the earlier answer back, Ctrl+Y gives it again, and the organizer is told each time', async () => {
    const { cal, g, reply } = await open([invite('a')]);
    await cal.answer('a', 'accepted');
    await cal.settled();
    await cal.undo();
    expect(reply('a')).toBeNull();
    await cal.redo();
    expect(reply('a')).toBe('accepted');
    await cal.undoLast();
    expect(reply('a')).toBeNull();
    expect(g.sent).toEqual(['a accepted', 'a needsAction', 'a accepted', 'a needsAction'].map((s) => `${s} (organizer told)`));
  });

  it('only an invite can be answered', async () => {
    const { cal, g } = await open([invite('mine', 'accepted', { invite: undefined, editable: true })]);
    expect(await cal.answer('mine', 'declined')).toBe(SAVE_FAILED);
    expect(await cal.answer('nothing', 'declined')).toBe(SAVE_FAILED);
    expect(g.sent).toEqual([]);
  });
});

describe('answering a repeating invite', () => {
  const days = (status: Status = 'needsAction') => [invite('s1', status, { series: 's' }), invite('s2', status, { series: 's', start: '2026-10-07T10:00', end: '2026-10-07T11:00' })];

  it('“Only this event” answers just that one', async () => {
    const { cal, g, reply } = await open(days(), invite('s'));
    await cal.answer('s1', 'declined');
    await cal.settled();
    expect(g.sent).toEqual(['s1 declined (organizer told)']);
    expect([reply('s1'), reply('s2')]).toEqual(['declined', null]);
  });

  it('“All events in the series” answers the series once, and Undo puts its earlier answer back', async () => {
    const { cal, g, reply } = await open(days('tentative'), invite('s', 'tentative'));
    expect(await cal.answer('s1', 'accepted', { all: true })).toBeNull();
    await cal.settled();
    expect(g.sent).toEqual(['get s', 's accepted (organizer told)', 'get s1']);
    expect([reply('s1'), reply('s2')]).toEqual(['accepted', 'accepted']);
    expect(cal.get().done?.text).toBe('You replied Yes');
    await cal.undo();
    expect(g.sent.at(-1)).toBe('s tentative (organizer told)');
    expect(reply('s2')).toBe('tentative');
  });

  it('an event that keeps its own answer at Google gets the new one too, and Undo and Ctrl+Y cover both', async () => {
    const [, two] = days('accepted');
    const { cal, g, reply } = await open([{ ...invite('s1', 'declined'), series: 's' }, two], invite('s', 'accepted'));
    g.alone.add('s1');
    expect(await cal.answer('s1', 'tentative', { all: true })).toBeNull();
    await cal.settled();
    expect(g.sent).toEqual(['get s', 's tentative (organizer told)', 'get s1', 's1 tentative (organizer told)']);
    expect([reply('s1'), reply('s2')]).toEqual(['tentative', 'tentative']);
    // Both back as they were.
    await cal.undo();
    expect(g.sent.slice(4)).toEqual(['s accepted (organizer told)', 's1 declined (organizer told)']);
    expect([reply('s1'), reply('s2')]).toEqual(['declined', 'accepted']);
    await cal.redo();
    expect([reply('s1'), reply('s2')]).toEqual(['tentative', 'tentative']);
  });

  it('also when its own answer happens to be the series’ (code review, 2027-01-02)', async () => {
    const { cal, g, reply } = await open(days(), invite('s'));
    // Answered alone and undone: Google keeps “not answered yet” for this one on its own, the same as the series says.
    await cal.answer('s1', 'accepted');
    await cal.settled();
    await cal.undo();
    expect(g.alone.has('s1')).toBe(true);
    expect(await cal.answer('s1', 'accepted', { all: true })).toBeNull();
    await cal.settled();
    expect([reply('s1'), reply('s2')]).toEqual(['accepted', 'accepted']);
    await cal.undo();
    expect([reply('s1'), reply('s2')]).toEqual([null, null]);
  });

  it('says so when only part of it reached Google, going and coming back', async () => {
    const own = { ...invite('s1', 'declined'), series: 's' };
    const other = { ...invite('s2', 'accepted'), series: 's' };
    const { cal, g, reply } = await open([own, other], invite('s', 'accepted'));
    g.alone.add('s1');
    g.refuse = ['s1'];
    expect(await cal.answer('s1', 'tentative', { all: true })).toBe(EVENT_NOT_ANSWERED);
    await cal.settled();
    // The list shows what Google has: the series answered, this event as it was. Undo puts the series back.
    expect([reply('s1'), reply('s2')]).toEqual(['declined', 'tentative']);
    await cal.undoLast();
    expect([reply('s1'), reply('s2')]).toEqual(['declined', 'accepted']);
    g.refuse = [];
    await cal.answer('s1', 'tentative', { all: true });
    await cal.settled();
    g.refuse = ['s1'];
    await cal.undo();
    expect(cal.get().done?.text).toBe(UNDO_PART);
  });

  it('while the series is on its way the message before goes and Ctrl+Z waits for it, so an older answer never races it (code review, 2027-01-02)', async () => {
    const { cal, g, reply } = await open(days(), invite('s'));
    await cal.answer('s1', 'accepted');
    await cal.settled();
    expect(cal.get().done?.text).toBe('You replied Yes');
    const before = cal.get().done!.undo!;
    let let_go = () => {};
    g.gate = new Promise<void>((done) => (let_go = done));
    const all = cal.answer('s1', 'declined', { all: true });
    await Promise.resolve();
    expect(cal.get().done).toBeNull();
    expect(cal.get().sending).toEqual(['s1']);
    const undone = cal.undoLast();
    await new Promise((r) => setTimeout(r));
    expect(g.sent.slice(1)).toEqual(['get s', 's declined (organizer told)']);
    let_go();
    expect(await all).toBeNull();
    await undone;
    await cal.settled();
    // Ctrl+Z took back the series' answer, not the older one, and its event has the answer it had before.
    expect([reply('s1'), reply('s2')]).toEqual(['accepted', null]);
    expect(cal.get().sending).toEqual([]);
    // The older message's Undo still steps its own change, after it.
    await before();
    expect(reply('s1')).toBeNull();
  });

  it('with no network nothing changes and the card says so; invited to one event only, it says to answer that one', async () => {
    const { cal, g, reply } = await open(days(), invite('s'));
    g.down = true;
    expect(await cal.answer('s1', 'accepted', { all: true })).toBe(SAVE_FAILED);
    expect(reply('s1')).toBeNull();
    g.down = false;
    g.master = null;
    expect(await cal.answer('s1', 'accepted', { all: true })).toBe(SERIES_NOT_INVITED);
    g.master = invite('s', 'needsAction', { invite: undefined, guests: [] });
    expect(await cal.answer('s1', 'accepted', { all: true })).toBe(SERIES_NOT_INVITED);
    expect(g.sent.filter((s) => !s.startsWith('get'))).toEqual([]);
  });
});
