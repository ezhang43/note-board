import type { DayKey } from './calendar';
import { KG_PER_LB } from './habits';
import type { WeightGoal } from './types';

// Weight EWMA trend smoothing, weekly trend velocity, all-time low detection, unit display,
// and synced goal + 25/50/75/100% milestone progress (Wave 1 #07a + Wave 2 #07b).

export type WeightUnit = 'kg' | 'lbs';
export const WEIGHT_UNIT_KEY = 'note-board:weight-unit';

export function readWeightUnit(): WeightUnit {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(WEIGHT_UNIT_KEY) === 'lbs' ? 'lbs' : 'kg';
  } catch {
    return 'kg';
  }
}

export function saveWeightUnit(unit: WeightUnit): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WEIGHT_UNIT_KEY, unit);
  } catch {
    // Storage blocked: keep in memory.
  }
}

const round1 = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
};

/** Converts canonical kg to display value rounded once to 0.1 in the chosen unit. */
export function kgToDisplay(kg: number, unit: WeightUnit): number {
  return round1(unit === 'lbs' ? kg / KG_PER_LB : kg);
}

/** Formats canonical kg (or delta) as a 1-decimal string in `unit`. */
export function formatWeight(kg: number, unit: WeightUnit): string {
  return kgToDisplay(kg, unit).toFixed(1);
}

/** Formats an unrounded kg/week rate in `unit`, rounding only once at display. */
export function formatRate(rateKgWk: number, unit: WeightUnit): string {
  const v = round1(unit === 'lbs' ? rateKgWk / KG_PER_LB : rateKgWk);
  if (v === 0) return `0.0 ${unit}/wk`;
  return `${v < 0 ? '−' : '+'}${Math.abs(v).toFixed(1)} ${unit}/wk`;
}

export interface WeightMilestone {
  mark: 25 | 50 | 75 | 100;
  reached: boolean;
  kg: number;
}

export interface WeightGoalProgress {
  pct: number;
  reached: boolean;
  remainingKg: number;
  milestones: WeightMilestone[];
}

/**
 * Progress and 25/50/75/100% milestone flags toward a synced weight goal (loss, gain, or maintenance).
 * When `goal.startKg` was omitted (set before any weigh-in), `fallbackStartKg` supplies the first weigh-in.
 * Comparisons use display-rounded values in `unit` too so `0.0 to go` always reads as Goal reached.
 */
export function weightGoalProgress(
  goal: WeightGoal,
  currentKg: number,
  fallbackStartKg?: number,
  unit: WeightUnit = 'kg',
): WeightGoalProgress {
  const startKg = goal.startKg ?? fallbackStartKg ?? currentKg;
  const totalDelta = goal.targetKg - startKg;
  const remainingKg = Math.abs(goal.targetKg - currentKg);
  const dispCur = kgToDisplay(currentKg, unit);
  const dispTarget = kgToDisplay(goal.targetKg, unit);
  const dispRem = round1(Math.abs(dispTarget - dispCur));
  const reached =
    totalDelta === 0
      ? goal.startKg !== undefined
        ? remainingKg <= 0.2 || dispRem === 0
        : dispRem === 0
      : totalDelta < 0
        ? currentKg <= goal.targetKg + 1e-6 || dispCur <= dispTarget
        : currentKg >= goal.targetKg - 1e-6 || dispCur >= dispTarget;
  const rawPct =
    totalDelta === 0
      ? reached
        ? 100
        : 0
      : ((currentKg - startKg) / totalDelta) * 100;
  const pct = reached ? 100 : Math.max(0, Math.min(100, rawPct));
  const milestones = ([25, 50, 75, 100] as const).map((mark) => ({
    mark,
    reached: reached || pct >= mark - 1e-6,
    kg: startKg + totalDelta * (mark / 100),
  }));
  return { pct, reached, remainingKg, milestones };
}

/** Daily smoothing factor (~7-day exponential moving average: 2 / (7 + 1) = 0.25). */
const DAILY_ALPHA = 0.25;

export interface WeightTrendPoint {
  day: DayKey;
  kg: number;
  trendKg: number;
}

const daysBetween = (a: DayKey, b: DayKey): number =>
  Math.max(1, Math.round((Date.parse(`${b}T12:00Z`) - Date.parse(`${a}T12:00Z`)) / 86400000));

/**
 * Computes a time-aware 7-day exponentially weighted moving average (EWMA) across chronological weigh-ins.
 * Missing days naturally scale alpha (`1 - (1 - 0.25)^dt`) so skipped weigh-ins never lag artificially.
 */
export function weightTrendSeries(entries: readonly { day: DayKey; kg: number }[]): WeightTrendPoint[] {
  const out: WeightTrendPoint[] = [];
  for (const e of entries) {
    if (out.length === 0) {
      out.push({ day: e.day, kg: e.kg, trendKg: e.kg });
      continue;
    }
    const prev = out[out.length - 1];
    const dt = daysBetween(prev.day, e.day);
    const alpha = 1 - Math.pow(1 - DAILY_ALPHA, dt);
    const trendKg = Math.round((prev.trendKg + alpha * (e.kg - prev.trendKg)) * 100) / 100;
    out.push({ day: e.day, kg: e.kg, trendKg });
  }
  return out;
}

/**
 * Unrounded weekly trend velocity in kg/week up to `latestDay`, using the trend point closest to
 * 7 days prior (within the prior 14 days, requiring at least a 2-day span). Round only at display.
 * Returns null when there is not enough history.
 */
export function weeklyTrendRate(series: readonly WeightTrendPoint[], latestDay: DayKey): number | null {
  const upto = series.filter((p) => p.day <= latestDay);
  if (upto.length < 2) return null;
  const latest = upto[upto.length - 1];
  const candidates = upto.slice(0, -1).filter((p) => {
    const d = daysBetween(p.day, latest.day);
    return d >= 2 && d <= 14;
  });
  if (!candidates.length) return null;
  const ref = candidates.reduce((best, cur) =>
    Math.abs(daysBetween(cur.day, latest.day) - 7) < Math.abs(daysBetween(best.day, latest.day) - 7) ? cur : best,
  );
  const dt = daysBetween(ref.day, latest.day);
  const rate = ((latest.trendKg - ref.trendKg) / dt) * 7;
  return Object.is(rate, -0) ? 0 : rate;
}

/**
 * Whether `latestDay` is a strictly new all-time scale low among recorded entries up to `latestDay`
 * (requires at least 3 total entries so the very first weigh-in doesn't show a badge).
 */
export function isNewLow(entries: readonly { day: DayKey; kg: number }[], latestDay: DayKey): boolean {
  const upto = entries.filter((e) => e.day <= latestDay);
  if (upto.length < 3) return false;
  const latest = upto[upto.length - 1];
  if (latest.day !== latestDay) return false;
  const priorMin = Math.min(...upto.slice(0, -1).map((e) => e.kg));
  return latest.kg < priorMin;
}
