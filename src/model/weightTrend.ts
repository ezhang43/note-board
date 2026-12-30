import type { DayKey } from './calendar';
import { parseKg } from './habits';

// Weight EWMA trend smoothing, weekly velocity, all-time low detection, and per-device kg/lbs display
// (Wave 1). Canonical storage on the Habits board always stays in kilograms.

export type WeightUnit = 'kg' | 'lbs';
export const WEIGHT_UNIT_KEY = 'note-board:weight-unit';
export const KG_TO_LBS = 2.20462262185;

/** Daily smoothing factor (~7-day exponential moving average: 2 / (7 + 1) = 0.25). */
const DAILY_ALPHA = 0.25;

/** Reads a saved per-device weight unit safely, defaulting to 'kg'. */
export function readWeightUnit(raw: string | null): WeightUnit {
  return raw === 'lbs' ? 'lbs' : 'kg';
}

/** Converts a canonical kg weight to the chosen display unit, rounded to 1 decimal place. */
export function displayWeight(kg: number, unit: WeightUnit): number {
  return unit === 'lbs' ? Math.round(kg * KG_TO_LBS * 10) / 10 : Math.round(kg * 10) / 10;
}

/** Formats a canonical kg weight with its unit suffix ("72.4 kg" or "159.6 lbs"). */
export function formatWeight(kg: number, unit: WeightUnit): string {
  return `${displayWeight(kg, unit).toFixed(1)} ${unit}`;
}

/** Parses a user-entered weight in `unit` (accepting '.' or ',' decimals) into canonical kg (20.0–400.0 kg), or null. */
export function parseWeightInput(raw: string, unit: WeightUnit): number | null {
  if (unit === 'kg') return parseKg(raw);
  const cleaned = raw.trim().replace(',', '.');
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const lbs = Number(cleaned);
  if (!Number.isFinite(lbs)) return null;
  const kg = Math.round((lbs / KG_TO_LBS) * 10) / 10;
  return parseKg(kg.toFixed(1));
}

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
 * Weekly trend velocity in kg/week up to `latestDay`, using the trend point closest to 7 days prior
 * (within the prior 14 days, requiring at least a 2-day span). Returns null when there is not enough history.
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
  const rounded = Math.round(rate * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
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
