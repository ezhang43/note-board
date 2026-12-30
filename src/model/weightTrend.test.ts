import { describe, expect, it } from 'vitest';
import {
  displayWeight,
  formatWeight,
  isNewLow,
  parseWeightInput,
  readWeightUnit,
  weeklyTrendRate,
  weightTrendSeries,
} from './weightTrend';

describe('weight unit conversion and parsing', () => {
  it('converts canonical kg to lbs rounded to 1 decimal place', () => {
    expect(displayWeight(72.4, 'kg')).toBe(72.4);
    expect(displayWeight(72.4, 'lbs')).toBe(159.6);
    expect(formatWeight(72.4, 'kg')).toBe('72.4 kg');
    expect(formatWeight(72.4, 'lbs')).toBe('159.6 lbs');
  });

  it('parses kg and lbs inputs (including comma decimals) into canonical kg within 20.0–400.0 kg', () => {
    expect(parseWeightInput('72.4', 'kg')).toBe(72.4);
    expect(parseWeightInput('72,4', 'kg')).toBe(72.4);
    expect(parseWeightInput('159.6', 'lbs')).toBe(72.4);
    expect(parseWeightInput('159,6', 'lbs')).toBe(72.4);
    expect(parseWeightInput('40', 'lbs')).toBeNull(); // below 20 kg
    expect(parseWeightInput('900', 'lbs')).toBeNull(); // above 400 kg
    expect(parseWeightInput('abc', 'lbs')).toBeNull();
  });

  it('reads per-device unit safely with kg fallback', () => {
    expect(readWeightUnit('lbs')).toBe('lbs');
    expect(readWeightUnit('kg')).toBe('kg');
    expect(readWeightUnit(null)).toBe('kg');
    expect(readWeightUnit('stones')).toBe('kg');
  });
});

describe('weightTrendSeries (time-aware 7-day EWMA)', () => {
  it('smooths a sudden overnight water-weight spike while keeping the downward trend steady', () => {
    const entries = [
      { day: '2026-10-01', kg: 73.4 },
      { day: '2026-10-02', kg: 73.2 },
      { day: '2026-10-03', kg: 73.0 },
      { day: '2026-10-04', kg: 72.8 },
      { day: '2026-10-05', kg: 72.6 },
      { day: '2026-10-06', kg: 73.5 }, // +0.9 kg salty-dinner spike
      { day: '2026-10-07', kg: 72.4 },
    ];
    const series = weightTrendSeries(entries);
    expect(series).toHaveLength(entries.length);
    expect(series[0].trendKg).toBe(73.4);
    // On the spike day, EWMA stays well below the raw 73.5 spike.
    expect(series[5].trendKg).toBeLessThan(73.15);
    expect(series[5].trendKg).toBeGreaterThan(72.8);
    // Final trend stays smoothly below the starting weight.
    expect(series[6].trendKg).toBeLessThan(series[0].trendKg);
  });

  it('adjusts alpha cleanly across multi-day gaps so missed days do not lag artificially', () => {
    const consecutive = weightTrendSeries([
      { day: '2026-10-01', kg: 80.0 },
      { day: '2026-10-02', kg: 76.0 },
    ]);
    const weekGap = weightTrendSeries([
      { day: '2026-10-01', kg: 80.0 },
      { day: '2026-10-08', kg: 76.0 },
    ]);
    expect(weekGap[1].trendKg).toBeLessThan(consecutive[1].trendKg);
  });
});

describe('weeklyTrendRate and isNewLow', () => {
  it('computes weekly trend rate in kg/wk and returns null with too few days', () => {
    const one = weightTrendSeries([{ day: '2026-10-01', kg: 73.0 }]);
    expect(weeklyTrendRate(one, '2026-10-01')).toBeNull();

    const steadyDrop = weightTrendSeries([
      { day: '2026-10-01', kg: 74.0 },
      { day: '2026-10-03', kg: 73.8 },
      { day: '2026-10-05', kg: 73.6 },
      { day: '2026-10-08', kg: 73.3 },
    ]);
    const rate = weeklyTrendRate(steadyDrop, '2026-10-08');
    expect(rate).not.toBeNull();
    expect(rate!).toBeLessThan(0);
    expect(rate!).toBeGreaterThan(-1.0);
  });

  it('marks New low only when there are at least 3 entries and the latest is strictly lower than all prior entries', () => {
    expect(isNewLow([{ day: '2026-10-01', kg: 73.0 }, { day: '2026-10-02', kg: 72.5 }], '2026-10-02')).toBe(false);
    expect(
      isNewLow(
        [
          { day: '2026-10-01', kg: 73.0 },
          { day: '2026-10-02', kg: 72.8 },
          { day: '2026-10-03', kg: 72.4 },
        ],
        '2026-10-03',
      ),
    ).toBe(true);
    // Tying a previous low is not a strictly new low.
    expect(
      isNewLow(
        [
          { day: '2026-10-01', kg: 73.0 },
          { day: '2026-10-02', kg: 72.4 },
          { day: '2026-10-03', kg: 72.4 },
        ],
        '2026-10-03',
      ),
    ).toBe(false);
  });
});
