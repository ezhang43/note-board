import { describe, expect, it } from 'vitest';
import { isNewLow, weeklyTrendRate, weightTrendSeries } from './weightTrend';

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
  it('returns an unrounded weekly trend rate in kg/wk (so display rounding happens once) and null with too few days', () => {
    const one = weightTrendSeries([{ day: '2026-10-01', kg: 73.0 }]);
    expect(weeklyTrendRate(one, '2026-10-01')).toBeNull();

    const steadyDrop = weightTrendSeries([
      { day: '2026-10-01', kg: 74.0 },
      { day: '2026-10-03', kg: 73.8 },
      { day: '2026-10-06', kg: 73.4 },
    ]);
    const rate = weeklyTrendRate(steadyDrop, '2026-10-06');
    expect(rate).not.toBeNull();
    // Exact unrounded trend change scaled to 7 days (not pre-rounded to 0.1 kg).
    const exact = ((steadyDrop[2].trendKg - steadyDrop[0].trendKg) / 5) * 7;
    expect(rate!).toBeCloseTo(exact, 6);
    expect(rate!).not.toBe(Math.round(exact * 10) / 10);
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
