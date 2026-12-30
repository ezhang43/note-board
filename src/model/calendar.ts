import type { Repeat } from './calendarRepeat.ts';

// Google Calendar side panel (owner request, 2026-10-06): the pure part. Days are 'YYYY-MM-DD' keys
// in the person's own time zone, times 'HH:MM' on the 24-hour clock (shown as 10am, 10:30am). The calendar's weeks run Sunday to Saturday (owner
// request, 2026-11-17): the week view shows the week of the picked day, the month grid starts each row on Sunday.
// Habits, the Journal and the other week features stay Monday first (`weekStart`).
// Calendar events aren't board data: they are never undone, synced with boards or kept in versions.

export type DayKey = string;
export type CalView = 'week' | 'month';

/** One event of the person's primary calendar, as the panel shows it. */
export interface CalEvent {
  id: string;
  title: string;
  allDay: boolean;
  /** All-day: the first day. Timed: local 'YYYY-MM-DDTHH:MM'. */
  start: string;
  /** All-day: the day after the last (as Google keeps it). Timed: local 'YYYY-MM-DDTHH:MM'. */
  end: string;
  /** The person's own events, without reminders of their own and not one of Google's special kinds. */
  editable: boolean;
  /** Where to open it in Google Calendar. */
  link: string;
  /** One event of a repeating series: the series' id (job #85). */
  series: string | null;
  /** Its guests as Google gave them (checked), the person themself included, marked `self`. */
  guests: Guest[];
  /** Timed: the time zone Google keeps it in (a series repeats in it), when Google says. */
  timeZone: string | null;
  /** One event of a series whose start was changed on its own (it isn't where the series put it). */
  moved: boolean;
  /** The person's answer to it, for its color (myAnswer); absent for Google's special kinds, which keep their usual look. */
  answer?: Answer;
  /** A meeting (isMeeting): someone else is on it or runs it; only meetings are green (greenLook). Absent: not one. */
  meeting?: true;
  /** The series' repeat rule lines (RRULE:…), present only on a series master fetched by id. */
  recurrence?: string[];
  /** Where the event takes place, when Google provides one (shown in the Month hover preview). */
  location?: string;
  /** Marked Free (`transparency: 'transparent'`) or a `workingLocation` entry: does not block free-time gaps. */
  free?: true;
}

/**
 * How the person stands with an event (owner request, 2026-11-21: "can accepted meetings be turned into green
 * color please?"; owner's answers: everything not declined is green, an unanswered or Maybe one also gets a
 * dashed edge; narrowed to meetings on 2026-11-22, see isMeeting and greenLook). `going`: their own event, or an invite they accepted; `unsure`: an invite they answered Maybe
 * to, or haven't answered; `declined`: they said No.
 */
export type Answer = 'going' | 'unsure' | 'declined';

/**
 * The person's answer to a raw Google event (it comes from outside, so it is checked), or null for one of
 * Google's special kinds (birthday, out of office, focus time, working location…), which keep their usual look.
 * Their own event, or one with no answer from them on it (no guest list, or they aren't on it), is `going`:
 * there is nothing to reply to. See vizCalendar's `attends` for the Visualizer's similar rule.
 */
export function myAnswer(e: Record<string, unknown>): Answer | null {
  if (e.eventType !== undefined && e.eventType !== 'default') return null;
  const attendees = Array.isArray(e.attendees) ? e.attendees : [];
  const me = attendees.find((a): a is Record<string, unknown> => typeof a === 'object' && a !== null && (a as { self?: unknown }).self === true);
  if (me?.responseStatus === 'declined') return 'declined';
  const organizer = e.organizer as { self?: unknown } | undefined;
  if (organizer?.self === true || !me) return 'going';
  return me.responseStatus === 'accepted' || (!organizer && me.responseStatus === undefined) ? 'going' : 'unsure';
}

/**
 * Whether a raw Google event is a real meeting (owner request, 2026-11-22: "the green color should only be
 * used for actual meetings/events, when I create things like reminders just for myself, it should remain
 * blue"): a person other than them is on its guest list (a booked room doesn't count), or someone else
 * organizes it and the person is invited (on its guest list). The person's own event with no other guests
 * (a reminder or block for themself), or one copied or imported from elsewhere with no guest list, is not.
 * Only guests with an email count, as on the event read (readGuest), so a change shown here keeps its color.
 */
export function isMeeting(e: Record<string, unknown>): boolean {
  const organizer = e.organizer as { self?: unknown } | undefined;
  const byOther = typeof organizer === 'object' && organizer !== null && organizer.self !== true;
  const guests = (Array.isArray(e.attendees) ? e.attendees : []).filter(
    (a): a is Record<string, unknown> => typeof a === 'object' && a !== null && typeof (a as { email?: unknown }).email === 'string' && (a as { email: string }).email !== '',
  );
  return guests.some((g) => (g.self !== true && g.resource !== true) || (byOther && g.self === true));
}

/**
 * How an event is colored: `green` for a meeting the person is going to, `unsure` (green, dashed) for one
 * they haven't accepted yet, null for the normal look (their own reminders in blue, declined ones and
 * Google's special kinds as before).
 */
export function greenLook(e: CalEvent): 'green' | 'unsure' | null {
  if (!e.meeting) return null;
  return e.answer === 'going' ? 'green' : e.answer === 'unsure' ? 'unsure' : null;
}

/** A guest of an event: the fields of Google's attendee kept, so an unchanged guest is sent back as it was. */
export type Guest = { email: string; self?: boolean } & Record<string, string | number | boolean>;

/**
 * No calendar access: Google's window was blocked or closed, or access wasn't given. With the calendar
 * helper (owner decision 2026-11-20) also: another Google account was picked than the one signed in
 * (`account`), Google needs to be asked once more to keep the connection (`again`), or the person
 * pressed Disconnect calendar (`disconnected`).
 */
export class NoAccess extends Error {
  constructor(readonly reason: 'window' | 'refused' | 'account' | 'again' | 'disconnected') {
    super(`No calendar access (${reason})`);
  }
}

/** What the add / change form holds. Dates are 'YYYY-MM-DD', times 'HH:MM'; an all-day event's end is its last day. */
export interface Draft {
  title: string;
  allDay: boolean;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  /** The other guests' email addresses (not the person themself). */
  guests: string[];
  /** How the event repeats (owner request, 2026-11-22); absent means unchanged / does not repeat. */
  repeat?: Repeat;
}

/** What is sent to Google to add or change an event. */
export interface EventBody {
  summary: string;
  start: { date: string } | { dateTime: string; timeZone: string };
  end: { date: string } | { dateTime: string; timeZone: string };
  /** Only when the guest list changed (or a new event has guests). */
  attendees?: Guest[];
  /** Only when the repeat rule is set or changed ([] clears recurrence on a series). */
  recurrence?: string[];
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const CALENDAR_HOME = 'https://calendar.google.com/';
const UNTITLED = '(No title)';

const pad = (n: number) => String(n).padStart(2, '0');
/** Minutes since midnight of an "HH:MM" time. */
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export function dayKey(d: Date): DayKey {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The day as a date at noon, in UTC, so adding days never trips over a clock change. */
function toDate(key: DayKey): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12));
}
const fromDate = (d: Date): DayKey => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function addDays(key: DayKey, n: number): DayKey {
  const d = toDate(key);
  d.setUTCDate(d.getUTCDate() + n);
  return fromDate(d);
}

export function addMonths(key: DayKey, n: number): DayKey {
  const [y, m, d] = key.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return fromDate(first);
}

/** The Monday on or before `key`: Habits, the Journal, the Completed panel, the visualizer and the week review use it. */
export const weekStart = (key: DayKey) => addDays(key, -((toDate(key).getUTCDay() + 6) % 7));

/** The Sunday on or before `key`: the calendar's week starts here. */
export const sundayStart = (key: DayKey) => addDays(key, -toDate(key).getUTCDay());

/** Seven days from `key`: the week view (from the week's Sunday), or a row of a month grid. */
export function weekDays(key: DayKey): DayKey[] {
  return Array.from({ length: 7 }, (_, i) => addDays(key, i));
}

/** Whole weeks covering every day of the month `key` is in: Sunday to Saturday, or Monday to Sunday with `'mon'` (Habits). */
export function monthGrid(key: DayKey, firstDay: 'sun' | 'mon' = 'sun'): DayKey[][] {
  const first = `${key.slice(0, 7)}-01`;
  const next = addMonths(first, 1);
  const weeks: DayKey[][] = [];
  for (let from = (firstDay === 'sun' ? sundayStart : weekStart)(first); from < next; from = addDays(from, 7)) weeks.push(weekDays(from));
  return weeks;
}

/** The days shown, `to` not included. */
export function viewRange(view: CalView, key: DayKey): { from: DayKey; to: DayKey } {
  if (view === 'week') return { from: sundayStart(key), to: addDays(sundayStart(key), 7) };
  const grid = monthGrid(key);
  return { from: grid[0][0], to: addDays(grid[grid.length - 1][6], 1) };
}

export function moveView(view: CalView, key: DayKey, step: number): DayKey {
  return view === 'week' ? addDays(key, 7 * step) : addMonths(key, step);
}

/** "Tue 6 Oct" */
export function dayLabel(key: DayKey): string {
  const d = toDate(key);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** "18–24 Oct 2026", "27 Sep – 3 Oct 2026", "27 Dec 2026 – 2 Jan 2027", "October 2026" */
export function rangeLabel(view: CalView, key: DayKey): string {
  const a = toDate(key);
  if (view === 'month') return `${MONTH_NAMES[a.getUTCMonth()]} ${a.getUTCFullYear()}`;
  const from = toDate(sundayStart(key));
  const to = toDate(addDays(sundayStart(key), 6));
  const part = (d: Date, year = false) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
  if (from.getUTCFullYear() !== to.getUTCFullYear()) return `${part(from, true)} – ${part(to, true)}`;
  if (from.getUTCMonth() !== to.getUTCMonth()) return `${part(from)} – ${part(to, true)}`;
  return `${from.getUTCDate()}–${part(to, true)}`;
}

const isDay = (s: unknown): s is DayKey => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && fromDate(toDate(s)) === s;
const isTime = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** A Google `start` / `end`: a day for all-day events, else a local 'YYYY-MM-DDTHH:MM'. */
export function readWhen(w: unknown): { allDay: boolean; at: string } | null {
  if (typeof w !== 'object' || w === null) return null;
  const { date, dateTime } = w as { date?: unknown; dateTime?: unknown };
  if (isDay(date)) return { allDay: true, at: date };
  if (typeof dateTime !== 'string') return null;
  const t = new Date(dateTime);
  if (Number.isNaN(t.getTime())) return null;
  return { allDay: false, at: `${dayKey(t)}T${pad(t.getHours())}:${pad(t.getMinutes())}` };
}

/** Only links into Google Calendar are opened from the panel. */
export function safeLink(url: unknown): string {
  if (typeof url !== 'string') return CALENDAR_HOME;
  try {
    const u = new URL(url);
    const ok = u.protocol === 'https:' && (u.hostname === 'calendar.google.com' || (u.hostname === 'www.google.com' && u.pathname.startsWith('/calendar')));
    return ok ? u.href : CALENDAR_HOME;
  } catch {
    return CALENDAR_HOME;
  }
}

/**
 * An event as Google's Calendar API sends it, checked (it comes from outside), or null to leave it
 * out. Only the person's own events can be changed here; the rest open in Google Calendar.
 */
export function parseEvent(raw: unknown): CalEvent | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.id !== 'string' || !e.id || e.status === 'cancelled') return null;
  const start = readWhen(e.start);
  const end = readWhen(e.end);
  if (!start || !end || start.allDay !== end.allDay) return null;
  const list = (x: unknown) => (Array.isArray(x) ? x.length : 0);
  const reminders = e.reminders as { overrides?: unknown } | undefined;
  const organizer = e.organizer as { self?: unknown } | undefined;
  // Repeating events and guests can be changed (job #85); a guest list Google cut short can't be
  // changed safely (the guests left out would be dropped), and a series itself is never listed.
  const editable =
    !list(e.recurrence) &&
    e.attendeesOmitted !== true &&
    !list(reminders?.overrides) &&
    (!organizer || organizer.self === true) &&
    (e.eventType === undefined || e.eventType === 'default');
  // Where the series put it (one event of a series): a different start means it was moved on its own.
  const first = readWhen(e.originalStartTime);
  const recurrence = Array.isArray(e.recurrence) ? e.recurrence.filter((r): r is string => typeof r === 'string' && r.trim() !== '') : [];
  const location = typeof e.location === 'string' && e.location.trim() ? e.location.trim() : undefined;
  const free = e.transparency === 'transparent' || e.eventType === 'workingLocation';
  return {
    id: e.id,
    title: typeof e.summary === 'string' && e.summary.trim() ? e.summary : UNTITLED,
    allDay: start.allDay,
    start: start.at,
    end: end.at,
    editable,
    link: safeLink(e.htmlLink),
    series: typeof e.recurringEventId === 'string' && e.recurringEventId ? e.recurringEventId : null,
    guests: Array.isArray(e.attendees) ? e.attendees.map(readGuest).filter((g): g is Guest => g !== null) : [],
    timeZone: start.allDay ? null : zoneOf(e.start),
    moved: first !== null && first.at !== start.at,
    ...withAnswer(myAnswer(e)),
    ...(isMeeting(e) && { meeting: true as const }),
    ...(recurrence.length > 0 && { recurrence }),
    ...(location && { location }),
    ...(free && { free: true as const }),
  };
}

/** The answer as an optional field: left out for Google's special kinds. */
const withAnswer = (answer: Answer | null | undefined) => (answer ? { answer } : {});

const zoneOf = (w: unknown) => {
  const zone = (w as { timeZone?: unknown }).timeZone;
  return typeof zone === 'string' && zone ? zone : null;
};

/** A Google attendee with an email address, keeping only its plain fields (it comes from outside). */
function readGuest(raw: unknown): Guest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const g = raw as Record<string, unknown>;
  if (typeof g.email !== 'string' || !g.email) return null;
  const plain = Object.entries(g).filter(([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean');
  return Object.fromEntries(plain) as Guest;
}

/** The events on a day (also those running over into it): all-day first, then by start time. */
export function eventsOnDay(events: CalEvent[], key: DayKey): CalEvent[] {
  const next = addDays(key, 1);
  return events
    .filter((e) => (e.allDay ? e.start <= key && key < e.end : e.start < `${next}T00:00` && (e.end > `${key}T00:00` || e.start === `${key}T00:00`)))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
}

/** One day of search results: the events that start on it. */
export interface SearchGroup {
  day: DayKey;
  events: CalEvent[];
}

/**
 * Search results (owner request, 2026-11-19) grouped by the day each event starts: today and later first, soonest at the
 * top, then earlier days, most recent first. Inside a day, all-day first, then by start time. An event Google sent twice is listed once.
 */
export function searchGroups(events: CalEvent[], today: DayKey): SearchGroup[] {
  const byDay = new Map<DayKey, CalEvent[]>();
  for (const e of new Map(events.map((e) => [e.id, e])).values()) {
    const day = e.start.slice(0, 10);
    byDay.set(day, [...(byDay.get(day) ?? []), e]);
  }
  const days = [...byDay.keys()].sort();
  const order = [...days.filter((d) => d >= today), ...days.filter((d) => d < today).reverse()];
  return order.map((day) => ({
    day,
    events: byDay.get(day)!.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start)),
  }));
}

/** A search heading: "Tue 6 Oct", with the year when it is not the year of `today` ("Sun 12 Oct 2025"). */
export function searchDayLabel(key: DayKey, today: DayKey): string {
  return key.slice(0, 4) === today.slice(0, 4) ? dayLabel(key) : `${dayLabel(key)} ${key.slice(0, 4)}`;
}

/**
 * Partial-match calendar search (owner request, 2026-11-23): every whitespace-separated term typed
 * must appear as a case-insensitive substring in at least one searchable field of the event.
 */
export function matchesSearch(fields: string[], query: string): boolean {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length || !fields.length) return false;
  const lowered = fields.map((f) => f.toLowerCase());
  return terms.every((term) => lowered.some((f) => f.includes(term)));
}

/**
 * Combines Google's full-text search results with local partial-match hits: deduplicated by id,
 * keeping at most `cap` soonest upcoming events (today and later) and `cap` most recent past events.
 */
export function mergeSearchResults(primary: CalEvent[], extra: CalEvent[], today: DayKey, cap = 125): CalEvent[] {
  if (cap <= 0) return [];
  const byId = new Map<string, CalEvent>();
  for (const e of primary) byId.set(e.id, e);
  for (const e of extra) if (!byId.has(e.id)) byId.set(e.id, e);
  const all = [...byId.values()];
  const ahead = all
    .filter((e) => e.start.slice(0, 10) >= today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, cap);
  const past = all
    .filter((e) => e.start.slice(0, 10) < today)
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(-cap);
  return [...ahead, ...past];
}

/** A day in the month grid shows up to `max` lines; when more events than that, the last line says "+n more". */
export function cellLines(events: CalEvent[], max: number): { shown: CalEvent[]; more: number } {
  if (events.length <= max) return { shown: events, more: 0 };
  return { shown: events.slice(0, max - 1), more: events.length - (max - 1) };
}

/** "10am", "10:30am", "12pm", "12am": a time the way Google Calendar writes it (from 'HH:MM'). */
export function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`;
}

/** "10am" on the day a timed event starts; nothing on the days it runs over into, or for all-day events. */
export function cellTime(e: CalEvent, key: DayKey): string {
  return !e.allDay && e.start.startsWith(key) ? clockLabel(e.start.slice(11)) : '';
}

/** "9:15 – 10am" / "11:30am – 1pm" (first time keeps am/pm only when it differs). */
export function gapTimeLabel(startTime: string, endTime: string): string {
  const [from, to] = [clockLabel(startTime), clockLabel(endTime)];
  return `${from.slice(-2) === to.slice(-2) ? from.slice(0, -2) : from} – ${to}`;
}

/** "10 – 11am", "11:30am – 1pm" (the first time keeps its am or pm only when it differs), or "All day". */
export function timeLabel(e: CalEvent): string {
  if (e.allDay) return 'All day';
  return gapTimeLabel(e.start.slice(11), e.end.slice(11));
}

/** A new event: an hour from 12:00 (noon) on the chosen day. */
export function newDraft(key: DayKey): Draft {
  return { title: '', allDay: false, startDate: key, startTime: '12:00', endDate: key, endTime: '13:00', guests: [] };
}

/** A new event pre-filled with a clickable free-time gap window (`startTime`–`endTime`, HH:MM) on `key`. */
export function gapDraft(key: DayKey, startTime: string, endTime: string): Draft {
  return { title: '', allDay: false, startDate: key, startTime, endDate: key, endTime, guests: [] };
}

/** An open timed slot between two non-declined timed events on a day (HH:MM on the 24-hour clock). */
export interface FreeGap {
  startTime: string;
  endTime: string;
  minutes: number;
}

export type WeekDayRow = { kind: 'event'; event: CalEvent } | { kind: 'gap'; gap: FreeGap };

const toHHMM = (total: number) => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

/** "30m free", "1h free", "1h 30m free". */
export function gapDurationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m free`;
  return m === 0 ? `${h}h free` : `${h}h ${m}m free`;
}

/**
 * Interleaves `events` (already sorted for `day`, as returned by `eventsOnDay`) with clickable
 * free-time gaps of at least `minMinutes` (default 30) between non-declined busy timed events.
 * Overlapping/nested events are merged via a running busy watermark so phantom gaps never appear;
 * all-day, declined, Free (`transparent`) and `workingLocation` entries do not block gaps.
 */
export function weekDayRows(dayEvents: CalEvent[], day: DayKey, minMinutes = 30): WeekDayRow[] {
  const rows: WeekDayRow[] = [];
  let busyEnd: number | null = null;
  for (const event of dayEvents) {
    if (!event.allDay && event.answer !== 'declined' && !event.free) {
      const startDay = event.start.slice(0, 10);
      const endDay = event.end.slice(0, 10);
      const s = startDay < day ? 0 : startDay > day ? 1440 : mins(event.start.slice(11));
      const end = endDay > day ? 1440 : endDay < day ? 0 : mins(event.end.slice(11));
      if (end > s) {
        if (busyEnd !== null && s - busyEnd >= minMinutes && s < 1440) {
          rows.push({ kind: 'gap', gap: { startTime: toHHMM(busyEnd), endTime: toHHMM(s), minutes: s - busyEnd } });
        }
        busyEnd = busyEnd === null ? end : Math.max(busyEnd, end);
      }
    }
    rows.push({ kind: 'event', event });
  }
  return rows;
}

export function draftFor(e: CalEvent): Draft {
  const guests = others(e);
  // The "(No title)" shown for an untitled event is the form's placeholder, never sent as its name.
  const title = e.title === UNTITLED ? '' : e.title;
  if (e.allDay) return { title, allDay: true, startDate: e.start, startTime: '12:00', endDate: addDays(e.end, -1), endTime: '13:00', guests };
  return { title, allDay: false, startDate: e.start.slice(0, 10), startTime: e.start.slice(11), endDate: e.end.slice(0, 10), endTime: e.end.slice(11), guests };
}

// Guests (job #85): the person's own events can have guests added (by email address) and removed.

/** Looks like an email address: something@something.something, no spaces or list characters. */
export function isEmail(s: string): boolean {
  return s.length <= 254 && /^[^\s@<>(),;:"[\]]+@[^\s@<>(),;:"[\]]+\.[^\s@<>(),;:"[\]]+$/.test(s);
}

/** The event's guests other than the person themself. */
const others = (e: CalEvent | null) => (e?.guests ?? []).filter((g) => !g.self).map((g) => g.email);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x.toLowerCase() === b[i].toLowerCase());

/** Whether to ask "Send update emails to guests?": the event has guests, or will have after the change. */
export function emailGuests(e: CalEvent | null, d: Draft | null): boolean {
  return others(e).length > 0 || (d?.guests.length ?? 0) > 0;
}

/** The form's guests with `email` added, unless it is there already or is the person's own address. */
export function withGuest(e: CalEvent | null, guests: string[], email: string): string[] {
  const known = [...guests, ...(e?.guests ?? []).filter((g) => g.self).map((g) => g.email)];
  return known.some((g) => g.toLowerCase() === email.toLowerCase()) ? guests : [...guests, email];
}

/**
 * The guest list to send when it changed, else null (nothing about guests is sent). The person
 * and the guests already there are sent back as Google gave them, so their answers stay. For the
 * whole series, `onto` is the series: only the guests added or removed here change its own list.
 */
export function guestChanges(e: CalEvent | null, d: Draft, onto: CalEvent | null = e): Guest[] | null {
  const had = others(e);
  if (same(had, d.guests)) return null;
  const has = (list: string[], email: string) => list.some((x) => x.toLowerCase() === email.toLowerCase());
  const kept = (onto?.guests ?? []).filter((g) => g.self || has(d.guests, g.email) || !has(had, g.email));
  const added = d.guests.filter((email) => !has(had, email) && !has(kept.map((g) => g.email), email));
  return [...kept, ...added.map((email) => ({ email }))];
}

/**
 * "All events in the series" (job #85): what the person changed in the form (`d` against `was`,
 * this event as it opened) put on the series, on its own first day; the rest stays as the series
 * has it, so a time or title this one event was given on its own doesn't spread to the whole series
 * (finding 1, 2026-10-17). The guests are worked out apart (guestChanges).
 */
export function seriesDraft(d: Draft, was: Draft, series: Draft): Draft {
  // Start and length in minutes from the start day (an all-day draft's times are fixed, so unchanged).
  const length = (x: Draft) => Math.round((toDate(x.endDate).getTime() - toDate(x.startDate).getTime()) / 60_000) + mins(x.endTime) - mins(x.startTime);
  const start = d.startTime !== was.startTime ? d.startTime : series.startTime;
  const end = mins(start) + (d.startTime !== was.startTime || length(d) !== length(was) ? length(d) : length(series));
  return {
    ...series,
    title: d.title.trim() !== was.title.trim() ? d.title : series.title,
    startTime: start,
    endTime: `${pad(Math.floor((end % 1440) / 60))}:${pad(end % 60)}`,
    endDate: addDays(series.startDate, Math.floor(end / 1440)),
    guests: d.guests,
  };
}

/**
 * "All events" from an event that was changed on its own (finding 2, 2026-10-17): the series'
 * change may not reach it (Google can keep its own title), so the title and guests changed in the
 * form go on it too. Only when it was moved or differs from the series on its day; its own time stays. Null: nothing to send.
 */
export function exceptionChange(e: CalEvent, d: Draft, series: CalEvent): Partial<EventBody> | null {
  const was = draftFor(e);
  const usual = moveDraftStart(draftFor(series), was.startDate);
  const own = e.moved || (['title', 'startTime', 'endTime', 'endDate'] as const).some((k) => usual[k] !== was[k]) || !same(usual.guests, was.guests);
  if (!own) return null;
  const attendees = guestChanges(e, d);
  const change = { ...(d.title.trim() !== was.title.trim() && { summary: d.title.trim() }), ...(attendees && { attendees }) };
  return Object.keys(change).length ? change : null;
}

/**
 * Whether "All events in the series" can be offered: a repeating event still on its own day and
 * still timed (or still all-day), since moving every event, or making them all-day, would change
 * the repeat rule.
 */
export function canChangeSeries(e: CalEvent | null, d: Draft): boolean {
  if (!e?.series) return false;
  const was = draftFor(e);
  return d.startDate === was.startDate && d.allDay === was.allDay;
}

/** A new start day moves the end day by as much, so the event keeps its length. */
export function moveDraftStart(d: Draft, startDate: string): Draft {
  if (!isDay(startDate)) return d;
  if (!isDay(d.startDate) || !isDay(d.endDate)) return { ...d, startDate };
  const shift = Math.round((toDate(startDate).getTime() - toDate(d.startDate).getTime()) / 86_400_000);
  return { ...d, startDate, endDate: addDays(d.endDate, shift) };
}

/**
 * Dragging an event onto another day (owner request, 2026-11-11): the event's draft moved by as many
 * days as `target` is from `grabbed`, the day it was picked up on (a multi-day event can be picked up
 * on any of its days, as in Google Calendar). Its time of day, length, title and guests stay; null
 * when dropped on the day it was picked up on. The same draft the form would save, so a drag is
 * saved, emailed about and undone exactly as a change made in the form.
 */
export function dragDraft(e: CalEvent, grabbed: DayKey, target: DayKey): Draft | null {
  if (!isDay(grabbed) || !isDay(target)) return null;
  const days = Math.round((toDate(target).getTime() - toDate(grabbed).getTime()) / 86_400_000);
  if (days === 0) return null;
  const d = draftFor(e);
  return moveDraftStart(d, addDays(d.startDate, days));
}

/**
 * A new start time moves the end time by as much, so the event keeps its length, as in Google
 * Calendar (job 216). A one-day event whose end would pass midnight ends at 23:59 instead (the
 * quick-add shows no end date); an event over several days carries its end across midnight.
 */
export function moveDraftStartTime(d: Draft, startTime: string): Draft {
  if (d.allDay || !isTime(startTime) || !isTime(d.startTime) || !isTime(d.endTime) || !isDay(d.startDate) || !isDay(d.endDate)) return { ...d, startTime };
  const days = Math.round((toDate(d.endDate).getTime() - toDate(d.startDate).getTime()) / 86_400_000);
  let end = mins(startTime) + days * 1440 + mins(d.endTime) - mins(d.startTime);
  // simple: one-day events are held to their day (23:59 at most), so a start moved past 22:59 and back shortens the length (no length is stored); upgrade by keeping the length apart from the end.
  if (days === 0) end = Math.min(Math.max(end, 0), 1439);
  return {
    ...d,
    startTime,
    endTime: `${pad(Math.floor((((end % 1440) + 1440) % 1440) / 60))}:${pad(((end % 60) + 60) % 60)}`,
    endDate: addDays(d.startDate, Math.floor(end / 1440)),
  };
}

/** "2:00 PM", "12:15 AM": a time as the time boxes show it (from 'HH:MM'; nothing for an empty box). */
export function timeText(hhmm: string): string {
  if (!isTime(hhmm)) return '';
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3)} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A time typed in a time box ("2:10pm", "14:10", "9", "930") as 'HH:MM', or null when it can't be read. */
export function parseTypedTime(typed: string): string | null {
  const m = /^(\d{1,2})(?:[:.]?([0-5]\d))?\s*(?:([ap])\.?m?\.?)?$/i.exec(typed.trim());
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  } else if (h > 23) return null;
  return `${pad(h)}:${m[2] ?? '00'}`;
}

export type TimeOption = { value: string; text: string; hint?: string };

/** The start list: a time every 15 minutes, all day. */
export function startTimeOptions(): TimeOption[] {
  return Array.from({ length: 96 }, (_, i) => {
    const value = `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`;
    return { value, text: timeText(value) };
  });
}

/** "15 mins", "1 hr", "1.5 hrs", "1 hr 15 mins": how long an event is, as Google's end list says. */
function lengthText(m: number): string {
  if (m < 60) return `${m} mins`;
  if (m % 30 === 0) return `${m / 60} ${m === 60 ? 'hr' : 'hrs'}`;
  return `${Math.floor(m / 60)} hr${m < 120 ? '' : 's'} ${m % 60} mins`;
}

/**
 * The end list: the first slot after the start on, each with the length it makes ("2:15 PM (15 mins)").
 * An end on a later day than the start (`sameDay` false) has no length to show and can be any time that day.
 */
export function endTimeOptions(startTime: string, sameDay: boolean): TimeOption[] {
  if (!sameDay || !isTime(startTime)) return startTimeOptions();
  const start = mins(startTime);
  return startTimeOptions()
    .filter((o) => mins(o.value) > start)
    .map((o) => ({ ...o, hint: lengthText(mins(o.value) - start) }));
}

/** Where in a time list `hhmm` is, or the nearest slot to it (the first for a box with no time); -1 for an empty list. */
export function nearestTimeOption(options: TimeOption[], hhmm: string): number {
  if (!options.length) return -1;
  if (!isTime(hhmm)) return 0;
  const gap = (o: TimeOption) => Math.abs(mins(o.value) - mins(hhmm));
  return options.reduce((best, o, i) => (gap(o) < gap(options[best]) ? i : best), 0);
}

/** What Google takes for a draft, or null when its dates don't make sense (end not after start). */
export function draftBody(d: Draft, timeZone: string): EventBody | null {
  const summary = d.title.trim();
  if (!isDay(d.startDate) || !isDay(d.endDate)) return null;
  if (d.allDay) {
    if (d.endDate < d.startDate) return null;
    return { summary, start: { date: d.startDate }, end: { date: addDays(d.endDate, 1) } };
  }
  if (!isTime(d.startTime) || !isTime(d.endTime)) return null;
  const start = `${d.startDate}T${d.startTime}:00`;
  const end = `${d.endDate}T${d.endTime}:00`;
  if (end <= start) return null;
  return { summary, start: { dateTime: start, timeZone }, end: { dateTime: end, timeZone } };
}

export const BAD_TIMES = 'The end must be after the start.';
export const REPEAT_SERIES_ONLY = 'Changing how it repeats applies to the whole series, so keep the same day and all-day setting.';

export interface DraftValidation {
  event: CalEvent | null;
  repeatChanged: boolean;
  repeatAnchor: DayKey;
  validateRepeat?: (repeat: Repeat, startDate: DayKey) => string | null;
}

/**
 * Plain-English validation error for a form draft before saving, or null when valid.
 * Repeat rules are checked for new/one-off events or when a series' repeat changed.
 */
export function validateDraft(d: Draft, { event, repeatChanged, repeatAnchor, validateRepeat }: DraftValidation): string | null {
  if (!draftBody(d, 'UTC')) return BAD_TIMES;
  if (!event?.series || repeatChanged) {
    const repeatErr = d.repeat && validateRepeat ? validateRepeat(d.repeat, repeatAnchor) : null;
    if (repeatErr) return repeatErr;
  }
  if (event?.series && repeatChanged && !canChangeSeries(event, d)) return REPEAT_SERIES_ONLY;
  return null;
}

/**
 * The event as the panel shows it while a change (`body`) is still on its way to Google (owner
 * request, 2026-11-17): `e` is the event as it was (null for a new one, then shown under `id`).
 */
export function savedEvent(e: CalEvent | null, body: EventBody, id: string): CalEvent {
  const when = (w: EventBody['start']) => ('date' in w ? w.date : w.dateTime.slice(0, 16));
  const guests = body.attendees ?? e?.guests ?? [];
  return {
    id,
    title: body.summary.trim() ? body.summary : UNTITLED,
    allDay: 'date' in body.start,
    start: when(body.start),
    end: when(body.end),
    editable: true,
    link: e?.link ?? CALENDAR_HOME,
    series: e?.series ?? null,
    guests,
    timeZone: 'timeZone' in body.start ? body.start.timeZone : null,
    moved: e?.moved ?? false,
    // A new event is the person's own; a changed one keeps the answer it had.
    ...withAnswer(e ? e.answer : 'going'),
    // Only the person's own events are changed here, so it is a meeting once it has another guest.
    ...(isMeeting({ attendees: guests }) && { meeting: true as const }),
    ...(e?.location && { location: e.location }),
  };
}

// The calendar access (Google's token, about an hour) is kept on this device, in localStorage, so a
// reload, a new tab or reopening the browser within the hour doesn't ask Google again (owner choice
// "Remember for the hour", 2026-10-19, job 107). The storage is passed as a getter, since even
// reaching it can throw where the browser blocks it.
export const ACCESS_KEY = 'note-board:calendar-access';
export interface Access {
  token: string;
  /** When it runs out, in ms since 1970. */
  expiresAt: number;
  /** Who it belongs to: the signed-in person's account id. */
  user: string;
}
type KeptStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function keepAccess(storage: () => KeptStorage | null, access: Access) {
  try {
    storage()?.setItem(ACCESS_KEY, JSON.stringify(access));
  } catch {
    // Blocked or full: the access is still kept in memory until the page is closed.
  }
}

export function dropAccess(storage: () => KeptStorage | null) {
  try {
    storage()?.removeItem(ACCESS_KEY);
  } catch {
    // Blocked: nothing was kept.
  }
}

/** The kept access if it is this person's with over a minute left; anything else is dropped. */
export function readAccess(storage: () => KeptStorage | null, user: string | null, now = Date.now()): Access | null {
  type Raw = { token?: unknown; expiresAt?: unknown; user?: unknown };
  let a: Raw | null = null;
  try {
    a = JSON.parse(storage()?.getItem(ACCESS_KEY) ?? 'null') as Raw | null;
  } catch {
    // Blocked or damaged: Google is asked as usual.
  }
  const { token, expiresAt, user: owner }: Raw = a && typeof a === 'object' ? a : {};
  if (typeof token === 'string' && token !== '' && typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > now + 60_000 && user !== null && owner === user) return { token, expiresAt, user };
  dropAccess(storage);
  return null;
}

// The panel's width (owner request, 2026-10-16): kept on this device for each view, so Week and Month
// can differ. Not board data. The window width is passed in, so this stays free of the DOM.
export const PANEL_MIN = 300;
export const PANEL_DEFAULT: Record<CalView, number> = { week: 420, month: 720 };
export const PANEL_STEP = 20;
export type PanelWidths = Record<CalView, number>;

/** A width between 300px and the window width minus 300px (so 300px of board stays visible). */
export function clampPanelWidth(width: number, windowWidth: number): number {
  return Math.max(PANEL_MIN, Math.min(Math.round(width), windowWidth - PANEL_MIN));
}

/** Target width when Month view is expanded on desktop (~80% of viewport, keeping PANEL_MIN of board). */
export function expandedMonthWidth(windowWidth: number): number {
  return clampPanelWidth(Math.round(windowWidth * 0.8), windowWidth);
}

/**
 * Split widths when the Month calendar is expanded beside the open Checklist panel on desktop:
 * both panels meet at a single divider (`left + right === windowWidth`), each at least `PANEL_MIN`.
 * `expandedRight` is the dragged expanded calendar width (null until dragged, defaulting to
 * `expandedMonthWidth(windowWidth)` or wider on very wide screens when Checklist is narrower).
 */
export function expandedSplitWidths(
  windowWidth: number,
  expandedRight: number | null,
  checklistSavedWidth: number,
): { left: number; right: number } {
  const maxRight = Math.max(PANEL_MIN, windowWidth - PANEL_MIN);
  const defaultRight = Math.max(expandedMonthWidth(windowWidth), windowWidth - clampPanelWidth(checklistSavedWidth, windowWidth));
  const right = Math.max(PANEL_MIN, Math.min(Math.round(expandedRight ?? defaultRight), maxRight));
  const left = Math.max(PANEL_MIN, windowWidth - right);
  return { left, right };
}

/** How many event lines a Month cell shows before "+N more": 3 when narrow, 4 at normal desktop width, 5 when wide/expanded. */
export function monthCellLimit(cellWidth: number): number {
  if (cellWidth < 60) return 3;
  if (cellWidth < 110) return 4;
  return 5;
}

/** The remembered widths, one for each name in `defaults`; anything missing or bad (not a number from 300 to 4000) is its default. */
export function readWidths<K extends string>(raw: string | null, defaults: Record<K, number>): Record<K, number> {
  let data: unknown = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    // simple: a damaged value is ignored; the defaults are used.
  }
  const out = { ...defaults };
  for (const k of Object.keys(defaults) as K[]) {
    const v = data && typeof data === 'object' ? (data as Record<string, unknown>)[k] : undefined;
    if (typeof v === 'number' && v >= PANEL_MIN && v <= 4000) out[k] = Math.round(v);
  }
  return out;
}

// The other side panels (owner request, job #127): each remembers its own width the same way, in
// their own key. The Journal and Habits start as wide as the calendar's Week view (owner request 2026-11-12).
/** The panels whose widths are kept in note-board:panel-widths: the right-hand ones, and the Checklist on the left (owner request, 2026-11-12). */
export type SidePanelId = 'history' | 'pomodoro' | 'completed' | 'journal' | 'habits' | 'checklist';
export const SIDE_DEFAULT: Record<SidePanelId, number> = { history: 300, pomodoro: 300, completed: 300, journal: PANEL_DEFAULT.week, habits: PANEL_DEFAULT.week, checklist: PANEL_DEFAULT.week };


/**
 * Whether the event shows in the days `from` to `to` (not included), as Google's own list of that window does
 * (owner request, 2026-11-20): it overlaps them. An all-day event ends the day after its last; a timed one that ends at
 * midnight is not in the next day. Times are local, so a wide fetch can be cut into weeks without asking again.
 */
export function eventInRange(e: Pick<CalEvent, 'start' | 'end'>, from: DayKey, to: DayKey): boolean {
  const at = (t: string) => (t.length === 10 ? `${t}T00:00` : t);
  const start = at(e.start);
  const end = at(e.end);
  const lo = `${from}T00:00`;
  // A zero-length event on the first minute still counts, as Google lists it.
  return start < `${to}T00:00` && (end > lo || start >= lo);
}
