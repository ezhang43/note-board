import { describe, expect, it } from 'vitest';
import type { CalEvent, EventBody } from '../model/calendar';
import { myReply, type Reply } from '../model/calendarReply';
import { CalendarApiError, createCalendar, SAVE_FAILED, SERIES_FAILED, SERIES_NOT_INVITED, UNDO_PART, type CalendarApi } from './calendar';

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

/** A pretend Google: `refuse` is the ids it refuses, `down` no network, `gate` holds its answers back. */
function google(events: CalEvent[], series: CalEvent | null = null) {
  const sent: string[] = [];
  const g = { sent, refuse: [] as string[], down: false, gate: Promise.resolve() as Promise<unknown>, master: series };
  const api: CalendarApi = {
    list: async () => events,
    listWide: async (_from, to) => ({ events, covered: to }),
    search: async () => [],
    async get(id) {
      sent.push(`get ${id}`);
      if (g.down) throw new TypeError('Failed to fetch');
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
      events = events.map((e) => (e.id === id || e.series === id ? { ...invite(e.id, status), series: e.series, moved: e.moved } : e));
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
    expect(g.sent).toEqual(['get s', 's accepted (organizer told)']);
    expect([reply('s1'), reply('s2')]).toEqual(['accepted', 'accepted']);
    expect(cal.get().done?.text).toBe('You replied Yes');
    await cal.undo();
    expect(g.sent.at(-1)).toBe('s tentative (organizer told)');
    expect(reply('s2')).toBe('tentative');
  });

  it('an event already answered on its own gets the answer too, as the series’ may not reach it', async () => {
    const [one, two] = days('accepted');
    const { cal, g } = await open([{ ...invite('s1', 'declined'), series: 's' }, two], invite('s', 'accepted'));
    expect(one.id).toBe('s1');
    expect(await cal.answer('s1', 'tentative', { all: true })).toBeNull();
    await cal.settled();
    expect(g.sent).toEqual(['get s', 's1 tentative (organizer told)', 's tentative (organizer told)']);
    // Both back as they were, the series first.
    await cal.undo();
    expect(g.sent.slice(3)).toEqual(['s accepted (organizer told)', 's1 declined (organizer told)']);
  });

  it('says so when only part of it reached Google, going and coming back', async () => {
    const own = { ...invite('s1', 'declined'), series: 's' };
    const { cal, g } = await open([own], invite('s', 'accepted'));
    g.refuse = ['s'];
    expect(await cal.answer('s1', 'tentative', { all: true })).toBe(SERIES_FAILED);
    const again = await open([own], invite('s', 'accepted'));
    await again.cal.answer('s1', 'tentative', { all: true });
    await again.cal.settled();
    again.g.refuse = ['s1'];
    await again.cal.undo();
    expect(again.cal.get().done?.text).toBe(UNDO_PART);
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
