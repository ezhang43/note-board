import { dayLabel, gapTimeLabel, type DayKey } from '../model/calendar';
import type { FreeGap } from '../model/calendarGaps';
import type { TodoItem } from '../model/types';

// Letting checklist items go on a day of the open Google Calendar panel, or on one of its free-time gaps (owner request,
// 2027-01-02). This file only finds and highlights the place under the pointer, marked as in eventDrag.ts (`data-day`,
// `data-drop`); the item drag (itemDom.ts) asks it, and the panel says what a drop does.

export interface CalendarSpot {
  day: DayKey;
  gap: Pick<FreeGap, 'startTime' | 'endTime'> | null;
  /** What is highlighted: the day, or the gap. */
  el: HTMLElement;
  /** The button the new event's form opens from. */
  opener: HTMLElement;
}
type Receive = (spot: CalendarSpot, items: TodoItem[]) => void;

let receive: Receive | null = null;
let marked: HTMLElement | null = null;

/** The open calendar panel takes dropped items; returns how to stop. */
export function takeItemDrops(take: Receive): () => void {
  receive = take;
  return () => void (receive = null);
}

/** Whether the open calendar's panel is at this point: any part of it, its header and scroll bar too. */
export const overCalendar = (x: number, y: number) => !!document.elementFromPoint(x, y)?.closest('.side-panel')?.querySelector('.cal');

/**
 * The day, or free-time gap, at this point of the open calendar; null anywhere else (also on a day found by its search), and
 * while the open form or card waits for Google (as for a dragged event).
 */
export function calendarSpotAt(x: number, y: number): CalendarSpot | null {
  if (!receive || document.querySelector('.side-panel .cal-card[data-busy]')) return null;
  const hit = document.elementFromPoint(x, y);
  const day = hit?.closest<HTMLElement>('.side-panel .cal [data-day]');
  const add = day?.querySelector<HTMLElement>('.cal-add, .cal-date');
  if (!hit || !day || !add) return null;
  const gap = hit.closest<HTMLElement>('.cal-gap');
  const { from, to } = gap?.dataset ?? {};
  const place = gap && from && to ? { gap: { startTime: from, endTime: to }, el: gap, opener: gap } : { gap: null, el: day, opener: add };
  return { day: day.dataset.day!, ...place };
}

/** What the dragged item's ghost says there. */
export const spotLabel = ({ day, gap }: CalendarSpot) => (gap ? `Add at ${gapTimeLabel(gap.startTime, gap.endTime)}` : `Add to ${dayLabel(day)}`);

/** Highlights the place under the pointer (null: none). */
export function markSpot(spot: CalendarSpot | null) {
  // Also keeps the Month grid's hover previews away during the drag.
  document.body.classList.toggle('cal-dragging', spot !== null);
  if (marked === (spot?.el ?? null)) return;
  marked?.removeAttribute('data-drop');
  marked = spot?.el ?? null;
  marked?.setAttribute('data-drop', '');
}

export const dropOnCalendar = (spot: CalendarSpot, items: TodoItem[]) => receive?.(spot, items);
