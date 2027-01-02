import { useSyncExternalStore } from 'react';
import { dayKey } from '../model/completed';
import type { StorageLike } from '../model/persist';
import * as model from '../model/pomodoro';
import { DEFAULT_POMODORO, LONGEST, POMODORO_KEY, readPomodoro, type Phase, type Pomodoro } from '../model/pomodoro';

// The focus timer on this device (owner request, 2026-10-06). Kept apart from the board store:
// it is a per-device setting, not board data, so it is never undone, synced or saved with a board.

export interface PomodoroHooks {
  /** A running round reached 0:00: `ended` is the round that ended, `next` the timer now (a focus round may be counting on). */
  onRoundEnd?: (ended: Phase, next: Pomodoro) => void;
  /** The first Start on this device: ask to show notifications. */
  askToNotify?: () => void;
}

const dayOf = (ms: number) => dayKey(new Date(ms));
/** Which end of a round a timer stands at: a different one in what is saved is another tab's doing. */
const mark = ({ timer }: Pomodoro) => `${timer.endsAt} ${timer.past ?? ''}`;

export function createPomodoro(storage: StorageLike | null, hooks: PomodoroHooks = {}) {
  /** What is saved on this device (another tab may have changed it), made safe to use now. */
  const stored = () => readPomodoro(safe(() => storage?.getItem(POMODORO_KEY) ?? null));
  function saved(): Pomodoro {
    let p = stored();
    const now = Date.now();
    // More time left than any round can have: the computer's clock was wrong.
    if (model.timeLeft(p, now) > LONGEST) p = { ...p, timer: DEFAULT_POMODORO.timer };
    // A round that ran out while the page was closed has simply moved on, or is counting (no chime for it now).
    return model.roundEnded(p, now) ? model.endRound(p, now, dayOf) : p;
  }

  let state = saved();
  /** The mark of what this page last saw saved (read, or written successfully). */
  let known = mark(stored());
  const listeners = new Set<() => void>();
  let timeout: ReturnType<typeof setTimeout> | undefined;

  function show(next: Pomodoro) {
    state = next;
    known = mark(stored());
    schedule();
    listeners.forEach((l) => l());
  }

  function set(next: Pomodoro) {
    if (next === state) return;
    if (safe(() => (storage?.setItem(POMODORO_KEY, JSON.stringify(next)), true))) known = mark(next);
    show(next);
  }

  // One timeout to the end of a running round (a single long timeout isn't slowed down in a
  // background tab the way a repeating one is).
  function schedule() {
    clearTimeout(timeout);
    const end = model.nextEnd(state);
    if (end === null) return;
    timeout = setTimeout(roundEnd, Math.min(LONGEST, Math.max(0, end - Date.now())));
  }

  function roundEnd() {
    const now = Date.now();
    if (!model.roundEnded(state, now)) return schedule();
    // Another tab may have ended this round already: then just show what it saved, without a chime.
    // simple: two tabs ending it at the very same moment may both chime.
    // A copy that differs from what this page last saved or read is another tab's; a full disk leaves it as it was.
    if (storage && mark(stored()) !== known) return show(saved());
    const before = state;
    set(model.endRound(before, now, dayOf));
    if (!model.isCounting(before)) hooks.onRoundEnd?.(before.timer.phase, state); // it chimed at 0:00 already
  }
  schedule();

  /** What a button does to the timer. If its round had run out unseen (see `check`), the press only catches up with that. */
  const press = (change: (p: Pomodoro, now: number) => Pomodoro) => () =>
    model.roundEnded(state, Date.now()) ? roundEnd() : set(change(state, Date.now()));

  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Catches up with a round that ran out while the computer slept: that can hold back its timeout. Called each time the clock is drawn. */
    check: () => void (model.roundEnded(state, Date.now()) && roundEnd()),
    /** Another tab changed the saved timer: show that. */
    reload: () => show(saved()),
    start() {
      if (!state.asked) {
        hooks.askToNotify?.();
        set({ ...state, asked: true });
      }
      set(model.start(state, Date.now()));
    },
    pause: press(model.pause),
    reset: press(model.reset),
    skip: press(model.skip),
    takeBreak: press(model.takeBreak),
    addTime: press(model.addTime),
    setLength: (which: Phase, minutes: number) => set(model.setLength(state, which, minutes)),
    setMuted: (muted: boolean) => set({ ...state, settings: { ...state.settings, muted } }),
    setVolume: (volume: number) => set(model.setVolume(state, volume)),
    setKeepCounting: (keepCounting: boolean) => set({ ...state, settings: { ...state.settings, keepCounting } }),
  };
}

export type PomodoroStore = ReturnType<typeof createPomodoro>;

/** Read the focus timer in a component; re-renders when it changes. */
export function usePomodoro(store: PomodoroStore): Pomodoro {
  return useSyncExternalStore(store.subscribe, store.get);
}

function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null; // storage switched off or full: the timer still works on this page
  }
}
