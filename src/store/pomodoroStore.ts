import { POMODORO_KEY, type Phase } from '../model/pomodoro';
import { askToNotify, chime, notifyIfHidden } from './env';
import { createPomodoro } from './pomodoro';

const ROUND_NAME: Record<Phase, string> = { focus: 'focus round', short: 'short break', long: 'long break' };

/**
 * The focus timer on this device (owner request, 2026-10-06). Kept in the browser's own storage,
 * not the board's: never synced, and the same for every demo person. Kept out of appStore.ts so
 * the signed-out sign-in screen never downloads timer/audio code.
 */
export const pomodoro = createPomodoro(
  (() => {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  })(),
  {
    askToNotify,
    onRoundEnd(ended, next) {
      if (!next.settings.muted) chime();
      const { phase } = next.timer;
      notifyIfHidden(ended === 'focus' ? 'Focus round done' : 'Break over', `Next: a ${next.settings[phase]}-minute ${ROUND_NAME[phase]}.`);
    },
  },
);
// With the board open in two tabs, each follows what the other does with the timer.
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => e.key === POMODORO_KEY && pomodoro.reload());
