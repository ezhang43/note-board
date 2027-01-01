import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIZ_SPEEDS, type VizSpeed, type Wedge } from '../model/visualizer';
import { startComb, type Palette } from './visualizerDraw';

// The Visualizer's frame loop. No browser here: a stand-in canvas whose drawing calls are counted, and a hand-turned
// frame clock.

/** A drawing surface that accepts any call; counts the clears (one per drawn picture). */
function surface(count: { clears: number }) {
  const ctx: unknown = new Proxy(function () {}, {
    get: (_t, key) => {
      if (key === 'measureText') return (s: string) => ({ width: s.length * 7 });
      if (key === 'clearRect') return () => void count.clears++;
      if (key === Symbol.toPrimitive) return () => 0;
      return ctx;
    },
    set: () => true,
    apply: () => ctx,
  });
  return ctx;
}

const palette: Palette = { dark: false, dot: '#e8dbb8', wood: '#eadcb4', pill: '#ffffff', ink: '#1c1b19', honey: '#ffcf3f', font: 'sans-serif', display: 'sans-serif' };
const wedges: Wedge[] = [{ key: 'a', name: 'Alpha', count: 2, hue: 0 }];
const slots = [0, 0];

function rig(speed: VizSpeed = 'chaotic', empty = false) {
  const count = { clears: 0 };
  const frames: ((t: number) => void)[] = [];
  let resize: () => void = () => {};
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => surface({ clears: 0 }) }) });
  vi.stubGlobal('requestAnimationFrame', (f: (t: number) => void) => frames.push(f));
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resize = cb;
      }
      observe() {}
      disconnect() {}
    },
  );
  const canvas = { clientWidth: 600, clientHeight: 400, width: 0, height: 0, dataset: {}, getContext: () => surface(count) } as unknown as HTMLCanvasElement;
  const landed: { at: number; total: number }[] = [];
  let now = 0;
  const stop = startComb({ canvas, wedges: empty ? [] : wedges, names: empty ? [] : [{ full: 'Alpha', short: 'Alpha' }], slots: empty ? [] : slots, palette, speed, cards: empty ? [] : [['a', 'b'], ['c', 'd']], onLanded: (total) => landed.push({ at: now, total }) });
  /** Turns the frame clock: runs the frames asked for so far, `n` times over, `step` ms apart. */
  const run = (n: number, from = 0, step = 16) => {
    for (let i = 0; i < n; i++) frames.splice(0).forEach((f) => f((now = from + i * step)));
  };
  return { count, frames, run, resize: () => resize(), landed, canvas, stop };
}

afterEach(() => vi.unstubAllGlobals());

describe('the Visualizer’s frame loop', () => {
  it('keeps drawing, one picture a frame, and a resize does not start a second loop', () => {
    const r = rig();
    r.run(30);
    expect(r.count.clears).toBe(30);
    r.resize();
    r.run(30, 500);
    expect(r.count.clears).toBe(60);
    expect(r.frames).toHaveLength(1);
  });

  it('says what has landed at most about three times a second, so the list can be read', () => {
    for (const { id } of VIZ_SPEEDS) {
      const r = rig(id);
      r.run(100, 0, 64);
      expect(r.landed.length).toBeGreaterThan(8);
      r.landed.slice(1).forEach((l, i) => {
        expect(l.at - r.landed[i].at).toBeGreaterThanOrEqual(300);
        expect(l.total).toBeGreaterThan(r.landed[i].total);
      });
    }
  });

  it('runs faster at each speed', () => {
    const totals = VIZ_SPEEDS.map(({ id }) => {
      const r = rig(id);
      r.run(100, 0, 64);
      return r.landed[r.landed.length - 1].total;
    });
    expect(totals[1]).toBeGreaterThan(totals[0]);
    expect(totals[2]).toBeGreaterThan(totals[1]);
  });

  it('with nothing to show it still draws the empty comb, and nothing ever lands', () => {
    const r = rig('chaotic', true);
    r.run(60);
    expect(r.count.clears).toBe(60);
    expect(r.landed).toEqual([]);
  });
});
