import { useEffect, useReducer } from 'react';
import { dayKey, type DayKey } from '../model/calendar';

/** How often an open panel looks at the date. Often, rather than once at midnight: a timer set for midnight can run hours late after the computer slept. */
const CHECK_MS = 30_000;

/** Today, kept right while a panel stays open: the panel redraws when the day changes. */
export function useToday(): DayKey {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const today = dayKey(new Date());
  useEffect(() => {
    const check = () => {
      if (dayKey(new Date()) !== today) redraw();
    };
    const timer = setInterval(check, CHECK_MS);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [today]);
  return today;
}
