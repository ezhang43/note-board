import { describe, expect, it } from 'vitest';
import { CARD_LEAVE_MS, CARD_LIFE_MS, CARD_PLACES, MAX_LABEL_CHARS, NAME_H, PACES, TILT, TRAY, combCells, combLayout, dealCard, fitLabel, lapOf, landedBy, launchAt, placeNames, potBurst, potLabel, showsCard, type LiveCard } from './vizComb';
import { MAX_WEDGES, VIZ_SPEEDS, type VizSpeed } from './visualizer';

// The honeycomb Visualizer (owner picks 2027-01-01: "the chaotic version" "of the honeycomb", and "keep the ability for
// users to select upbeat vs chaotic vs wild"): its pace, its cells, where the cards and names stand.

const SPEEDS = VIZ_SPEEDS.map((s) => s.id);

describe('the pace: a steady stream at every speed, never a pause', () => {
  it('lands about 3, 5 and 8 items a second', () => {
    const perSecond = (s: VizSpeed) => landedBy(60_000, PACES[s]) / 60;
    expect(SPEEDS.map((s) => Math.round(perSecond(s)))).toEqual([3, 5, 8]);
  });

  it('never leaves half a second between two launches', () => {
    for (const s of SPEEDS) for (let k = 1; k < 300; k++) {
      const gap = launchAt(k, PACES[s]) - launchAt(k - 1, PACES[s]);
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(500);
    }
  });

  it('counts a launch from the moment it is due, and none before the start', () => {
    for (const s of SPEEDS) {
      expect(landedBy(-1, PACES[s])).toBe(0);
      for (let k = 0; k < 200; k++) {
        expect(landedBy(launchAt(k, PACES[s]), PACES[s])).toBe(k + 1);
        expect(landedBy(launchAt(k, PACES[s]) - 1, PACES[s])).toBe(k);
      }
    }
  });
});

describe('lapOf: how many landings before the comb empties and fills again', () => {
  it('is once round a long list, and whole rounds of a short one, so a few items do not empty it every second', () => {
    expect(lapOf(58)).toBe(58);
    expect(lapOf(24)).toBe(24);
    for (const n of [1, 2, 3, 5, 7, 10, 23]) {
      expect(lapOf(n) % n).toBe(0);
      expect(lapOf(n)).toBeGreaterThanOrEqual(24);
      expect(lapOf(n)).toBeLessThan(24 + n);
    }
  });
});

describe('the comb', () => {
  it('has a hole in the middle for the pot, and shares its cells out between the groups, side by side', () => {
    const one = combCells(1);
    expect(one.cells).toHaveLength(120);
    expect(Math.min(...one.cells.map((c) => Math.hypot(c.x, c.y)))).toBeGreaterThan(2);
    for (const groups of [1, 2, 9, MAX_WEDGES + 1]) {
      const { cells, of } = combCells(groups);
      expect(of).toHaveLength(groups);
      expect(of.flat().sort((a, b) => a - b)).toEqual(cells.map((_, i) => i)); // every cell once
      expect(Math.min(...of.map((o) => o.length))).toBeGreaterThanOrEqual(7);
      expect(cells.every((c) => of[c.group].includes(cells.indexOf(c)))).toBe(true);
    }
  });

  it('is an empty comb when there is nothing to show', () => {
    expect(combCells(0).cells).toHaveLength(120);
    expect(combCells(0).of).toEqual([]);
  });
});

/** Stages the Visualizer really gets: big and small computers, a narrow window, phones upright and on their side. */
const STAGES: [number, number][] = [[1500, 1000], [1040, 900], [960, 700], [900, 600], [620, 800], [420, 700], [300, 700], [390, 546], [375, 480], [360, 480], [320, 480], [544, 390], [500, 320], [900, 280], [367, 260], [600, 220]];

describe('combLayout', () => {
  for (const [w, h] of STAGES) {
    it(`on a ${w} by ${h} stage the tray and eight cards are whole on it, and no card covers another`, () => {
      const g = combLayout(w, h);
      expect(g.cx - g.rx * TRAY).toBeGreaterThanOrEqual(0);
      expect(g.cx + g.rx * TRAY).toBeLessThanOrEqual(w);
      expect(g.cy - g.rx * TILT * TRAY).toBeGreaterThan(0);
      expect(g.cy + g.rx * TILT * TRAY).toBeLessThan(g.floor);
      expect(g.floor).toBeLessThanOrEqual(h);
      expect(g.places).toHaveLength(CARD_PLACES);
      const boxes = g.places.map((p) => ({ l: p.x - g.cardW / 2, r: p.x + g.cardW / 2, t: p.y, b: p.y + g.cardH }));
      for (const b of boxes) {
        expect(b.l).toBeGreaterThanOrEqual(0);
        expect(b.r).toBeLessThanOrEqual(w);
        expect(b.t).toBeGreaterThanOrEqual(0);
        expect(b.b).toBeLessThanOrEqual(h);
      }
      boxes.forEach((p, i) => boxes.slice(i + 1).forEach((q) => expect(p.r <= q.l || q.r <= p.l || p.b <= q.t || q.b <= p.t).toBe(true)));
    });
  }

  it('fills most of the width on a computer and on a phone', () => {
    expect((combLayout(1040, 900).rx * 2) / 1040).toBeGreaterThan(0.8);
    expect((combLayout(390, 546).rx * 2) / 390).toBeGreaterThan(0.75);
  });

  it('on an upright phone the cards stand in two columns under the comb, never over it', () => {
    const g = combLayout(390, 546);
    expect(Math.min(...g.places.map((p) => p.y))).toBeGreaterThanOrEqual(g.floor);
    expect(g.cardW).toBeGreaterThan(150);
  });
});

describe('the cards: up to 8 at a time (owner request 2026-12-30)', () => {
  /** Plays `ms` of the stream with `n` items and gives what is showing after each landing. */
  function play(n: number, speed: VizSpeed, ms: number) {
    const pace = PACES[speed];
    let cards: LiveCard[] = [];
    const steps: { at: number; cards: LiveCard[] }[] = [];
    for (let k = 0; launchAt(k, pace) < ms; k++) {
      const at = launchAt(k, pace);
      if (showsCard(k, n, pace.every)) cards = dealCard(cards, k % n, at);
      steps.push({ at, cards: cards.filter((c) => c.until > at) });
    }
    return steps;
  }

  for (const speed of SPEEDS) {
    it(`${speed}: fills all 8 places and keeps nearly all of them filled, never more, never the same item twice`, () => {
      const steps = play(58, speed, 40_000);
      const staying = steps.map((s) => s.cards.filter((c) => c.until - s.at > CARD_LEAVE_MS));
      expect(Math.max(...staying.map((c) => c.length))).toBe(CARD_PLACES);
      const going = staying.filter((_, i) => steps[i].at > 4000);
      expect(going.reduce((sum, c) => sum + c.length, 0) / going.length).toBeGreaterThan(6.5);
      for (const c of staying) {
        expect(new Set(c.map((x) => x.place)).size).toBe(c.length);
        expect(new Set(c.map((x) => x.index)).size).toBe(c.length);
      }
    });
  }

  it('every card stays long enough to read', () => {
    for (const speed of SPEEDS) {
      const ends = new Map<number, LiveCard>();
      for (const s of play(58, speed, 30_000)) for (const c of s.cards) ends.set(c.at, c);
      for (const c of [...ends.values()].slice(0, -CARD_PLACES)) expect(c.until - c.at).toBeGreaterThan(2000);
    }
    expect(CARD_LIFE_MS).toBeGreaterThan(2500);
  });

  it('every item gets a turn, whatever the length of the list', () => {
    for (const speed of SPEEDS) for (const n of [1, 2, 7, 8, 9, 30, 57, 58, 60]) {
      const seen = new Set<number>();
      for (const s of play(n, speed, 90_000)) for (const c of s.cards) seen.add(c.index);
      expect(seen.size, `${speed}, ${n} items`).toBe(n);
    }
  });

  it('shows one card each for a few items, not eight copies', () => {
    for (const speed of SPEEDS) for (const s of play(3, speed, 20_000)) expect(new Set(s.cards.map((c) => c.index)).size).toBe(s.cards.length);
  });
});

describe('potBurst: the pot bursting on the beat', () => {
  it('is over before the next one starts, at every speed, so no piece vanishes in the air', () => {
    for (const s of SPEEDS) {
      const { every, lasts } = potBurst(PACES[s]);
      expect(lasts).toBeLessThanOrEqual(every);
      expect(lasts).toBeGreaterThan(800);
    }
  });
});

describe('potLabel: the count on the honey pot', () => {
  it('is always wider and taller than the number on it, however small the pot', () => {
    for (const pot of [10, 12, 18, 30, 55]) for (const digits of [1, 2, 3, 4, 5]) {
      const label = potLabel(pot, digits * 0.6); // a digit is about 0.6 of the font size wide
      expect(label.font).toBeGreaterThanOrEqual(12);
      expect(label.w).toBeGreaterThan(digits * 0.6 * label.font + 4);
      expect(label.h).toBeGreaterThan(label.font);
    }
  });

  it('keeps its shape on a big pot, where a usual count fits', () => {
    const label = potLabel(50, 1.2);
    expect([label.font, label.w, label.h].map(Math.round)).toEqual([23, 56, 27]);
  });
});

describe('placeNames', () => {
  const turned = (n: number, spin: number) => Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * Math.PI * 2 + spin);
  const check = (w: number, h: number, widths: number[]) => {
    const g = combLayout(w, h);
    for (let s = 0; s < 72; s++) {
      const at = placeNames(widths, turned(widths.length, (s / 72) * Math.PI * 2), g);
      at.forEach((p, i) => {
        expect(p.x - widths[i] / 2).toBeGreaterThanOrEqual(0);
        expect(p.x + widths[i] / 2).toBeLessThanOrEqual(w);
        expect(p.y - NAME_H / 2).toBeGreaterThanOrEqual(0);
        expect(p.y + NAME_H / 2).toBeLessThanOrEqual(g.floor);
        at.slice(i + 1).forEach((q, j) => {
          const apart = Math.abs(p.x - q.x) >= (widths[i] + widths[i + 1 + j]) / 2 - 0.5 || Math.abs(p.y - q.y) >= NAME_H - 0.5;
          expect(apart, `${w}x${h}, turn ${s}, names ${i} and ${i + 1 + j}`).toBe(true);
        });
      });
    }
  };

  it('keeps the nine categories whole on the stage and off each other at every turn, on a computer and a phone', () => {
    const full = [156, 68, 158, 136, 140, 130, 90, 134, 72];
    const short = [84, 68, 66, 74, 76, 80, 90, 72, 72];
    for (const [w, h] of [[1500, 1000], [1040, 900], [900, 600]]) check(w, h, full);
    for (const [w, h] of [[390, 546], [360, 480], [320, 480]]) check(w, h, short);
  });

  it('and the most boards there can be', () => {
    check(1040, 900, Array.from({ length: MAX_WEDGES }, (_, i) => 90 + ((i * 37) % 110)));
    check(390, 546, Array.from({ length: MAX_WEDGES }, (_, i) => 70 + ((i * 37) % 40)));
  });
});

describe('fitLabel', () => {
  // A stand-in for measureText: 10 pixels a character, recording what it was asked to measure.
  const ruler = () => {
    const calls: string[] = [];
    return { calls, measure: (s: string) => (calls.push(s), s.length * 10) };
  };

  it('keeps a name that fits, and measures it once', () => {
    const r = ruler();
    expect(fitLabel('Home', 100, r.measure)).toBe('Home');
    expect(r.calls).toHaveLength(1);
  });

  it('cuts a long name to the longest start that fits, with an ellipsis', () => {
    const text = fitLabel('Kitchen renovation', 100, ruler().measure);
    expect(text).toBe('Kitchen r…');
    expect(text.length * 10).toBeLessThanOrEqual(100);
  });

  it('cuts a huge name to the character cap first, then asks the ruler only a handful of times', () => {
    const r = ruler();
    const text = fitLabel('x'.repeat(100000), 200, r.measure);
    expect(text).toBe(`${'x'.repeat(19)}…`);
    expect(r.calls.length).toBeLessThanOrEqual(10);
    expect(Math.max(...r.calls.map((c) => c.length))).toBeLessThanOrEqual(MAX_LABEL_CHARS + 1);
  });

  it('never returns more than the cap, even with room for it all', () => {
    expect(fitLabel('y'.repeat(500), 100000, ruler().measure).length).toBeLessThanOrEqual(MAX_LABEL_CHARS + 1);
  });

  it('never gives an empty name or a lone ellipsis for a real name: it keeps at least the first word', () => {
    expect(fitLabel('Garage', 5, ruler().measure)).toBe('Garage');
    expect(fitLabel('Errands & shopping', 5, ruler().measure)).toBe('Errands…');
    expect(fitLabel('Learning', 30, ruler().measure)).toBe('Learning');
    expect(fitLabel('', 100, ruler().measure)).toBe('');
    for (const name of ['A', 'Calls & messages', 'Money & admin', 'x'.repeat(500), 'Social & family']) {
      for (const room of [0, 5, 20, 60, 100, 400]) {
        const t = fitLabel(name, room, ruler().measure);
        expect(t.replace('…', '').trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('keeps a long first word short rather than keeping all of it', () => {
    expect(fitLabel('x'.repeat(500), 5, ruler().measure)).toBe(`${'x'.repeat(8)}…`);
  });

  it('shows the whole name whenever it fits, and cuts from the end when it does not', () => {
    expect(fitLabel('Errands & shopping', 180, ruler().measure)).toBe('Errands & shopping');
    expect(fitLabel('Errands & shopping', 120, ruler().measure)).toBe('Errands & s…');
  });
});
