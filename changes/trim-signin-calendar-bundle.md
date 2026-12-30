## Keep calendar UI helpers out of the sign-in screen bundle (2026-12-31)

- Moved the calendar Week-view free-gap helpers (`calendarGaps.ts`) and event-form time picker helpers (`calendarTimePicker.ts`) out of `calendar.ts` so the published sign-in screen downloads less JavaScript and stays well within its script budget.
