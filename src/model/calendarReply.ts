import type { CalEvent, EventBody } from './calendar.ts';

// Answering an invite (owner request, 2027-01-02): Yes, Maybe or No on an invite's card, without opening Google
// Calendar. The pure part. Only the person's own entry on the guest list is read or sent; the event stays the organizer's.

/** An answer to an invite, in Google's words. Null where one is expected: not answered yet. */
export type Reply = 'accepted' | 'tentative' | 'declined';

export const REPLIES: { reply: Reply; label: string }[] = [
  { reply: 'accepted', label: 'Yes' },
  { reply: 'tentative', label: 'Maybe' },
  { reply: 'declined', label: 'No' },
];
export const replyLabel = (reply: Reply) => REPLIES.find((r) => r.reply === reply)!.label;

/**
 * Whether a raw Google event (it comes from outside, so it is checked) is an invite the person can answer: an
 * ordinary event someone else organizes, with the person on its guest list. Google's special kinds are not.
 */
export function isInvite(e: Record<string, unknown>): boolean {
  if (e.eventType !== undefined && e.eventType !== 'default') return false;
  const organizer = e.organizer as { self?: unknown } | null | undefined;
  if (typeof organizer !== 'object' || organizer === null || organizer.self === true) return false;
  const attendees: unknown[] = Array.isArray(e.attendees) ? e.attendees : [];
  return attendees.some((a) => {
    const g = a as { self?: unknown; email?: unknown } | null;
    return g?.self === true && typeof g.email === 'string' && g.email !== '';
  });
}

/** The person's answer to the event, or null when they haven't given one. */
export function myReply(e: CalEvent): Reply | null {
  const status = e.guests.find((g) => g.self)?.responseStatus;
  return REPLIES.find((r) => r.reply === status)?.reply ?? null;
}

const replied = (reply: Reply | null) => ({ responseStatus: reply ?? 'needsAction' });

/** The event as the panel shows it with this answer, before Google has it (its color and dashed edge follow `answer`, as myAnswer reads it). */
export function withReply(e: CalEvent, reply: Reply | null): CalEvent {
  return {
    ...e,
    guests: e.guests.map((g) => (g.self ? { ...g, ...replied(reply) } : g)),
    answer: reply === 'accepted' ? 'going' : reply === 'declined' ? 'declined' : 'unsure',
  };
}

/**
 * What tells Google the answer: the person's own entry alone. `attendeesOmitted` is Google's way to "only update the
 * participant's response" (the Events reference), so a guest list that is long or out of date here is never sent back.
 */
export function replyBody(e: CalEvent, reply: Reply | null): Partial<EventBody> {
  return { attendeesOmitted: true, attendees: e.guests.filter((g) => g.self).map((g) => ({ ...g, ...replied(reply) })) };
}
