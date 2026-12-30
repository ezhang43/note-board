import type { CalEvent, DayKey, Draft } from './calendar';

// Clickable free-time gaps in Google Calendar Week view (kept separate from calendar.ts so the
// eager sign-in screen bundle never pulls Week-view UI helpers).

/** An open timed slot between two non-declined timed events on a day (HH:MM on the 24-hour clock). */
export interface FreeGap {
  startTime: string;
  endTime: string;
  minutes: number;
}

export type WeekDayRow = { kind: 'event'; event: CalEvent } | { kind: 'gap'; gap: FreeGap };

const pad = (n: number) => String(n).padStart(2, '0');
const mins = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const toHHMM = (total: number) => `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;

/** A new event pre-filled with a clickable free-time gap window (`startTime`–`endTime`, HH:MM) on `key`. */
export function gapDraft(key: DayKey, startTime: string, endTime: string): Draft {
  return { title: '', allDay: false, startDate: key, startTime, endDate: key, endTime, guests: [] };
}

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
