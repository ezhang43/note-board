import { describe, expect, it } from 'vitest';
import { gapTimeLabel, parseEvent, type CalEvent } from './calendar';
import { gapDraft, gapDurationLabel, weekDayRows } from './calendarGaps';

function timed(id: string, start: string, end: string, extra: Partial<CalEvent> = {}): CalEvent {
  return {
    id,
    title: id,
    allDay: false,
    start,
    end,
    editable: true,
    link: 'https://calendar.google.com/',
    series: null,
    guests: [],
    timeZone: null,
    moved: false,
    ...extra,
  };
}

function allDay(id: string, start: string, end: string): CalEvent {
  return {
    id,
    title: id,
    allDay: true,
    start,
    end,
    editable: true,
    link: 'https://calendar.google.com/',
    series: null,
    guests: [],
    timeZone: null,
    moved: false,
  };
}

describe('gapDurationLabel', () => {
  it('formats minutes, whole hours, and hours+minutes cleanly', () => {
    expect(gapDurationLabel(30)).toBe('30m free');
    expect(gapDurationLabel(45)).toBe('45m free');
    expect(gapDurationLabel(60)).toBe('1h free');
    expect(gapDurationLabel(90)).toBe('1h 30m free');
    expect(gapDurationLabel(150)).toBe('2h 30m free');
  });
});

describe('weekDayRows', () => {
  const day = '2026-11-15';

  it('inserts a gap row between timed events separated by at least 30 minutes', () => {
    const list = [
      timed('a', `${day}T09:00`, `${day}T09:15`),
      timed('b', `${day}T10:00`, `${day}T11:00`),
      timed('c', `${day}T11:15`, `${day}T12:00`), // 15m gap: too short
      timed('d', `${day}T14:30`, `${day}T15:30`), // 2h 30m gap
    ];
    const rows = weekDayRows(list, day);
    expect(rows.map((r) => (r.kind === 'event' ? r.event.id : `${r.gap.startTime}-${r.gap.endTime} (${r.gap.minutes}m)`))).toEqual([
      'a',
      '09:15-10:00 (45m)',
      'b',
      'c',
      '12:00-14:30 (150m)',
      'd',
    ]);
  });

  it('handles nested and overlapping events without creating phantom gaps', () => {
    const list = [
      timed('long', `${day}T09:00`, `${day}T11:00`),
      timed('nested', `${day}T09:30`, `${day}T10:00`),
      timed('after', `${day}T12:00`, `${day}T13:00`),
    ];
    const rows = weekDayRows(list, day);
    expect(rows.map((r) => (r.kind === 'event' ? r.event.id : `${r.gap.startTime}-${r.gap.endTime}`))).toEqual([
      'long',
      'nested',
      '11:00-12:00',
      'after',
    ]);
  });

  it('ignores all-day events and declined meetings when computing free time', () => {
    const list = [
      allDay('hol', day, '2026-11-16'),
      timed('a', `${day}T09:00`, `${day}T09:30`),
      timed('declined', `${day}T10:00`, `${day}T10:30`, { answer: 'declined', meeting: true }),
      timed('b', `${day}T11:00`, `${day}T12:00`),
    ];
    const rows = weekDayRows(list, day);
    expect(rows.map((r) => (r.kind === 'event' ? r.event.id : `${r.gap.startTime}-${r.gap.endTime}`))).toEqual([
      'hol',
      'a',
      'declined',
      '09:30-11:00',
      'b',
    ]);
  });

  it('ignores events marked Free (transparent) and timed workingLocation events', () => {
    const workingLoc = parseEvent({
      id: 'wl',
      summary: 'Office',
      eventType: 'workingLocation',
      start: { dateTime: `${day}T09:00:00` },
      end: { dateTime: `${day}T17:00:00` },
    })!;
    const freeEv = parseEvent({
      id: 'f1',
      summary: 'Optional hold',
      transparency: 'transparent',
      start: { dateTime: `${day}T10:00:00` },
      end: { dateTime: `${day}T10:45:00` },
    })!;
    expect(workingLoc.free).toBe(true);
    expect(freeEv.free).toBe(true);
    const list = [
      workingLoc,
      timed('a', `${day}T09:00`, `${day}T09:30`),
      freeEv,
      timed('b', `${day}T11:00`, `${day}T12:00`),
    ];
    const rows = weekDayRows(list, day);
    expect(rows.map((r) => (r.kind === 'event' ? r.event.id : `${r.gap.startTime}-${r.gap.endTime}`))).toEqual([
      'wl',
      'a',
      'f1',
      '09:30-11:00',
      'b',
    ]);
  });

  it('clamps multi-day timed events cleanly to the day boundaries', () => {
    const list = [
      timed('overnight', '2026-11-14T22:00', `${day}T08:00`),
      timed('morning', `${day}T10:00`, `${day}T11:00`),
      timed('late', `${day}T23:00`, '2026-11-16T01:00'),
    ];
    const rows = weekDayRows(list, day);
    expect(rows.map((r) => (r.kind === 'event' ? r.event.id : `${r.gap.startTime}-${r.gap.endTime}`))).toEqual([
      'overnight',
      '08:00-10:00',
      'morning',
      '11:00-23:00',
      'late',
    ]);
  });

  it('returns only event rows when there are 0 or 1 timed events', () => {
    expect(weekDayRows([], day)).toEqual([]);
    const single = [timed('only', `${day}T10:00`, `${day}T11:00`)];
    expect(weekDayRows(single, day)).toEqual([{ kind: 'event', event: single[0] }]);
  });
});

describe('gapTimeLabel', () => {
  it('formats same-meridiem and cross-meridiem gap ranges like Google Calendar', () => {
    expect(gapTimeLabel('09:15', '10:00')).toBe('9:15 – 10am');
    expect(gapTimeLabel('11:00', '12:30')).toBe('11am – 12:30pm');
    expect(gapTimeLabel('13:00', '14:30')).toBe('1 – 2:30pm');
  });
});

describe('gapDraft', () => {
  it('builds a timed EventForm draft pre-filled with the exact gap window', () => {
    expect(gapDraft('2026-11-15', '09:15', '10:00')).toEqual({
      title: '',
      allDay: false,
      startDate: '2026-11-15',
      startTime: '09:15',
      endDate: '2026-11-15',
      endTime: '10:00',
      guests: [],
    });
  });
});
