import { describe, expect, it } from 'vitest';
import { greenLook, parseEvent } from './calendar';
import { isInvite, myReply, replyBody, replyLabel, withReply } from './calendarReply';

// Answering an invite with Yes, Maybe or No (owner request, 2027-01-02).

const me = (over: Record<string, unknown> = {}) => ({ email: 'me@example.com', self: true, responseStatus: 'needsAction', ...over });
const pat = { email: 'pat@example.com', organizer: true, responseStatus: 'accepted' };
const invite = (over: Record<string, unknown> = {}) => ({
  id: 'x',
  summary: 'Book club',
  organizer: { email: 'pat@example.com' },
  start: { dateTime: '2026-10-06T10:00:00' },
  end: { dateTime: '2026-10-06T11:00:00' },
  attendees: [pat, me()],
  ...over,
});
const read = (over: Record<string, unknown> = {}) => parseEvent(invite(over))!;

describe('which events can be answered', () => {
  it('someone else’s event with the person on its guest list', () => {
    expect(isInvite(invite())).toBe(true);
    expect(read().invite).toBe(true);
    // Google left the other guests out (a long list): the person's own entry is enough.
    expect(read({ attendees: [me()], attendeesOmitted: true }).invite).toBe(true);
    // One of a repeating series, and the series itself.
    expect(read({ recurringEventId: 's' }).invite).toBe(true);
    expect(read({ recurrence: ['RRULE:FREQ=WEEKLY'] }).invite).toBe(true);
  });

  it('not the person’s own event, one they aren’t invited to, or one of Google’s special kinds', () => {
    expect(read({ organizer: { email: 'me@example.com', self: true } }).invite).toBeUndefined();
    expect(read({ organizer: undefined }).invite).toBeUndefined();
    expect(read({ attendees: [pat] }).invite).toBeUndefined();
    expect(read({ attendees: undefined }).invite).toBeUndefined();
    expect(read({ eventType: 'fromGmail' }).invite).toBeUndefined();
  });

  it('odd data from outside is read safely', () => {
    expect(isInvite({ organizer: 'pat', attendees: [me()] })).toBe(false);
    expect(isInvite({ organizer: {}, attendees: 'everyone' })).toBe(false);
    expect(isInvite({ organizer: {}, attendees: [null, 5, { self: true }] })).toBe(false); // no address to answer with
  });
});

describe('the person’s answer', () => {
  it('is read from their own entry; no reply yet, or one Google doesn’t name, is none', () => {
    expect(myReply(read())).toBeNull();
    for (const r of ['accepted', 'tentative', 'declined'] as const) expect(myReply(read({ attendees: [pat, me({ responseStatus: r })] }))).toBe(r);
    expect(myReply(read({ attendees: [pat, me({ responseStatus: 'whatever' })] }))).toBeNull();
    expect(myReply(read({ attendees: [pat] }))).toBeNull();
  });

  it('is Yes, Maybe or No in words', () => {
    expect([replyLabel('accepted'), replyLabel('tentative'), replyLabel('declined')]).toEqual(['Yes', 'Maybe', 'No']);
  });

  it('shows at once on the event: Yes is green, Maybe keeps the dashed edge, No is no longer green', () => {
    const e = read();
    expect(greenLook(e)).toBe('unsure');
    expect(greenLook(withReply(e, 'accepted'))).toBe('green');
    expect(greenLook(withReply(e, 'tentative'))).toBe('unsure');
    expect(greenLook(withReply(e, 'declined'))).toBeNull();
    expect(withReply(e, 'declined').answer).toBe('declined');
    expect(myReply(withReply(e, 'tentative'))).toBe('tentative');
    // Only their own answer changes, and the event it was made from is left as it was.
    expect(withReply(e, 'accepted').guests[0]).toEqual(e.guests[0]);
    expect(myReply(e)).toBeNull();
  });
});

describe('what is sent to Google', () => {
  it('is only the person’s own entry, so no other guest and nothing of the event is touched', () => {
    const e = read({ attendees: [pat, me({ comment: 'Running late', additionalGuests: 1 })] });
    expect(replyBody(e, 'accepted')).toEqual({
      attendeesOmitted: true,
      attendees: [{ email: 'me@example.com', self: true, responseStatus: 'accepted', comment: 'Running late', additionalGuests: 1 }],
    });
  });

  it('can put “no reply yet” back (Undo)', () => {
    expect(replyBody(read(), null).attendees?.[0].responseStatus).toBe('needsAction');
  });
});
