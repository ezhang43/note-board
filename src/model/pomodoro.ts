// Focus timer (Pomodoro), owner request 2026-10-06: 25 minutes of focus, a 5-minute break, and a
// 15-minute long break after every 4 focus rounds. A per-device setting, like the light / dark
// choice: not board data, not undoable, not synced. A running round is kept as the time it ends
// (not a ticking counter), so the time left is right after a reload or a sleeping computer.
// A focus round that reaches 0:00 keeps counting up until the break is taken (owner request, 2027-01-02).

export type Phase = 'focus' | 'short' | 'long';

export interface PomodoroSettings {
  /** Lengths in whole minutes. */
  focus: number;
  short: number;
  long: number;
  /** No chime when a round ends. */
  muted: boolean;
  /** How loud the chime is, MIN_VOLUME to 100. */
  volume: number;
  /** A focus round counts on past 0:00 until "Take a break"; off: the break is set up at 0:00. */
  keepCounting: boolean;
}

export interface PomodoroTimer {
  phase: Phase;
  /** Which focus round of the 4 this is (a break keeps the number of the round before it). */
  round: number;
  /** Running: when the round ends (ms since 1970). */
  endsAt: number | null;
  /** Paused: the time left (ms). Neither set: stopped at the round's full length (and any `extra`). */
  left: number | null;
  /** Minutes "+5 min" added to a round that hasn't started (not its `left`, so a new length still counts at once). */
  extra?: number;
  /**
   * Focus minutes to log when this round reaches 0:00: its length when it started (so changing settings
   * mid-round logs the original duration) plus any "+5 min"; after 0:00 only the minutes added since.
   */
  startedMinutes?: number;
  /**
   * Set once a focus round has reached 0:00 and been logged: 'counting' up since `endsAt`, or 'extended'
   * (counting down again after "+5 min").
   */
  past?: 'counting' | 'extended';
}

export interface TodayFocus {
  day: string;
  rounds: number;
  minutes: number;
}

export interface Pomodoro {
  settings: PomodoroSettings;
  timer: PomodoroTimer;
  /** Notifications were asked for already (on the first Start). */
  asked: boolean;
  /** Completed focus rounds on this device for one local day (used by Journal’s “Insert today’s summary”). */
  todayFocus?: TodayFocus;
}

/** Where this device keeps the timer and its settings. */
export const POMODORO_KEY = 'note-board:pomodoro';
/** Focus rounds before a long break. */
export const ROUNDS = 4;
export const MIN_MINUTES = 1;
export const MAX_MINUTES = 120;
/** What the "+5 min" button adds to the round. */
export const MORE_MINUTES = 5;
export const MIN_VOLUME = 10;

const MINUTE = 60_000;
/** Longest a round can have left, and longest it counts on past 0:00 (after that the person has walked away). */
export const LONGEST = MAX_MINUTES * MINUTE;

export const DEFAULT_POMODORO: Pomodoro = {
  settings: { focus: 25, short: 5, long: 15, muted: false, volume: 50, keepCounting: true },
  timer: { phase: 'focus', round: 1, endsAt: null, left: null },
  asked: false,
};

export const isRunning = (p: Pomodoro) => p.timer.endsAt !== null;

/** Past 0:00 and counting up. */
export const isCounting = (p: Pomodoro) => p.timer.past === 'counting';

/** The full length of the current round (minutes). */
const fullLength = (p: Pomodoro) => p.settings[p.timer.phase] + (p.timer.extra ?? 0);

/** Time left in the current round (ms), never below 0. */
export function timeLeft(p: Pomodoro, now: number): number {
  const { endsAt, left } = p.timer;
  if (endsAt !== null) return Math.max(0, endsAt - now);
  return left ?? fullLength(p) * MINUTE;
}

/** Time since 0:00 (ms) while counting up. */
const timePast = (p: Pomodoro, now: number) => Math.max(0, now - (p.timer.endsAt ?? now));

/** When the running round next needs `endRound`: at 0:00, or, counting up, when it has gone on too long. Null: not running. */
export const nextEnd = ({ timer }: Pomodoro) => (timer.endsAt !== null && timer.past === 'counting' ? timer.endsAt + LONGEST : timer.endsAt);

/** Whether that moment has come by `now`. */
export function roundEnded(p: Pomodoro, now: number): boolean {
  const end = nextEnd(p);
  return end !== null && now >= end;
}

const withTimer = (p: Pomodoro, timer: Partial<PomodoroTimer>): Pomodoro => ({ ...p, timer: { ...p.timer, ...timer } });

export function start(p: Pomodoro, now: number): Pomodoro {
  if (isRunning(p)) return p;
  const fresh = p.timer.left === null;
  const startedMinutes = p.timer.phase === 'focus' ? (fresh ? fullLength(p) : (p.timer.startedMinutes ?? p.settings.focus)) : undefined;
  return withTimer(p, { endsAt: now + timeLeft(p, now), left: null, extra: undefined, ...(startedMinutes !== undefined ? { startedMinutes } : {}) });
}

export function pause(p: Pomodoro, now: number): Pomodoro {
  if (!isRunning(p) || isCounting(p)) return p;
  return withTimer(p, { endsAt: null, left: timeLeft(p, now) });
}

/** Stops the round and puts it back to its full length (the round number stays). */
export const reset = (p: Pomodoro): Pomodoro => ({ ...p, timer: { phase: p.timer.phase, round: p.timer.round, endsAt: null, left: null } });

/** Moves on to the next round, stopped at its full length: after a round ends, or on Skip. */
export function skip(p: Pomodoro): Pomodoro {
  const { phase, round } = p.timer;
  const next: Pick<PomodoroTimer, 'phase' | 'round'> =
    phase === 'focus' ? { phase: round >= ROUNDS ? 'long' : 'short', round } : { phase: 'focus', round: phase === 'long' ? 1 : round + 1 };
  return { ...p, timer: { ...next, endsAt: null, left: null } };
}

/** Adds minutes to the focus round logged last. */
const logMore = (p: Pomodoro, minutes: number): Pomodoro =>
  p.todayFocus && minutes > 0 ? { ...p, todayFocus: { ...p.todayFocus, minutes: p.todayFocus.minutes + minutes } } : p;

/** Logs the whole minutes worked past 0:00. */
const logPast = (p: Pomodoro, now: number) => logMore(p, Math.floor(timePast(p, now) / MINUTE));

/** Records one completed focus round on `day` (YYYY-MM-DD); only called when a focus round runs to completion. */
export function recordFocusRound(p: Pomodoro, day: string): Pomodoro {
  if (p.timer.phase !== 'focus') return p;
  const minutes = p.timer.startedMinutes ?? p.settings.focus;
  if (p.timer.past) return logMore(p, minutes); // "+5 min" after its 0:00: the same round, on the day it was logged
  const cur = p.todayFocus?.day === day ? p.todayFocus : { day, rounds: 0, minutes: 0 };
  return { ...p, todayFocus: { day, rounds: cur.rounds + 1, minutes: cur.minutes + minutes } };
}

/**
 * The timer once its running round has ended by `now` (see `roundEnded`): a focus round is logged and keeps
 * counting up, if that is switched on; a break, or a count that went on too long, moves on to the next round.
 */
export function endRound(p: Pomodoro, now: number, dayOf: (ms: number) => string): Pomodoro {
  if (isCounting(p)) return skip(p);
  const logged = recordFocusRound(p, dayOf(p.timer.endsAt ?? now));
  if (p.timer.phase !== 'focus' || !p.settings.keepCounting) return skip(logged);
  const counting = withTimer(logged, { past: 'counting' });
  return roundEnded(counting, now) ? skip(counting) : counting;
}

/** "Take a break" while counting past 0:00: logs the extra minutes and starts the break. */
export const takeBreak = (p: Pomodoro, now: number): Pomodoro => (isCounting(p) ? start(skip(logPast(p, now)), now) : p);

/** Whether "+5 min" fits: a round never has more than MAX_MINUTES left. */
export const canAddTime = (p: Pomodoro, now: number) => timeLeft(p, now) + MORE_MINUTES * MINUTE <= LONGEST;

/** "+5 min": a longer round this once, running, paused or not started; past 0:00 it counts down 5 more minutes. */
export function addTime(p: Pomodoro, now: number): Pomodoro {
  if (!canAddTime(p, now)) return p;
  if (p.timer.endsAt === null && p.timer.left === null) return withTimer(p, { extra: (p.timer.extra ?? 0) + MORE_MINUTES });
  const time = timeLeft(p, now) + MORE_MINUTES * MINUTE;
  const clock = isRunning(p) ? { endsAt: now + time } : { left: time };
  if (isCounting(p)) return withTimer(logPast(p, now), { ...clock, past: 'extended', startedMinutes: MORE_MINUTES });
  const focus = p.timer.phase === 'focus' ? { startedMinutes: (p.timer.startedMinutes ?? p.settings.focus) + MORE_MINUTES } : {};
  return withTimer(p, { ...clock, ...focus });
}

const goodMinutes = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= MIN_MINUTES && (n as number) <= MAX_MINUTES;

/** A new length for focus or a break, in whole minutes (it replaces minutes added before the start); anything else changes nothing. */
export function setLength(p: Pomodoro, which: Phase, minutes: number): Pomodoro {
  if (!goodMinutes(minutes)) return p;
  const next = { ...p, settings: { ...p.settings, [which]: minutes } };
  return which === p.timer.phase ? withTimer(next, { extra: undefined }) : next;
}

const goodVolume = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= MIN_VOLUME && (n as number) <= 100;

/** How loud the chime is, MIN_VOLUME to 100 (the tick box turns it off); anything else changes nothing. */
export const setVolume = (p: Pomodoro, volume: number): Pomodoro => (goodVolume(volume) ? { ...p, settings: { ...p.settings, volume } } : p);

/** "18:42": minutes and seconds left, part-seconds rounded up (so 0:00 shows only at the end). */
export function formatTime(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** What the clock shows: the time left (18:42), or the time since 0:00 (+02:10), part-seconds rounded down. */
export const clockText = (p: Pomodoro, now: number): string =>
  isCounting(p) ? `+${formatTime(Math.floor(timePast(p, now) / 1000) * 1000)}` : formatTime(timeLeft(p, now));

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const timeOrNull = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);

/** What this device saved; a missing or bad value falls back to its default. */
export function readPomodoro(text: string | null): Pomodoro {
  let data: unknown;
  try {
    data = JSON.parse(text ?? '');
  } catch {
    return DEFAULT_POMODORO;
  }
  if (!isObject(data)) return DEFAULT_POMODORO;
  const s = isObject(data.settings) ? data.settings : {};
  const d = DEFAULT_POMODORO.settings;
  const settings: PomodoroSettings = {
    focus: goodMinutes(s.focus) ? s.focus : d.focus,
    short: goodMinutes(s.short) ? s.short : d.short,
    long: goodMinutes(s.long) ? s.long : d.long,
    muted: typeof s.muted === 'boolean' ? s.muted : d.muted,
    volume: goodVolume(s.volume) ? s.volume : d.volume,
    keepCounting: typeof s.keepCounting === 'boolean' ? s.keepCounting : d.keepCounting,
  };
  const t = isObject(data.timer) ? data.timer : {};
  const good =
    (t.phase === 'focus' || t.phase === 'short' || t.phase === 'long') &&
    Number.isInteger(t.round) &&
    (t.round as number) >= 1 &&
    (t.round as number) <= ROUNDS &&
    timeOrNull(t.endsAt) &&
    timeOrNull(t.left);
  const timer: PomodoroTimer = good
    ? {
        phase: t.phase as Phase,
        round: t.round as number,
        endsAt: t.endsAt as number | null,
        left: t.left as number | null,
        ...(t.endsAt === null && t.left === null && goodMinutes(t.extra) && settings[t.phase as Phase] + t.extra <= MAX_MINUTES ? { extra: t.extra } : {}),
        // "+5 min" can take it over MAX_MINUTES, so the limit is the one for a day's minutes (below).
        ...(Number.isInteger(t.startedMinutes) && (t.startedMinutes as number) >= 1 && (t.startedMinutes as number) <= 10000
          ? { startedMinutes: t.startedMinutes as number }
          : {}),
        ...(t.phase === 'focus' && ((t.past === 'counting' && t.endsAt !== null) || t.past === 'extended') ? { past: t.past as PomodoroTimer['past'] } : {}),
      }
    : DEFAULT_POMODORO.timer;
  const f = isObject(data.todayFocus) ? data.todayFocus : null;
  const todayFocus: TodayFocus | undefined =
    f &&
    typeof f.day === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(f.day) &&
    Number.isInteger(f.rounds) &&
    (f.rounds as number) >= 1 &&
    (f.rounds as number) <= 500 &&
    Number.isInteger(f.minutes) &&
    (f.minutes as number) >= 1 &&
    (f.minutes as number) <= 10000
      ? { day: f.day, rounds: f.rounds as number, minutes: f.minutes as number }
      : undefined;
  return todayFocus ? { settings, timer, asked: data.asked === true, todayFocus } : { settings, timer, asked: data.asked === true };
}
