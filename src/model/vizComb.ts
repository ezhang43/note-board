import type { VizSpeed } from './visualizer';

// The shape and the pace of the Visualizer's honeycomb (owner pick 2027-01-01: the lively honeycomb, "the chaotic
// version"). Pure maths, no drawing: where the cells, the cards and the names are on a stage of any size, and which
// item lands when. The drawing is in components/visualizerDraw.ts.

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A steady "random" number from 0 to 1 for a whole number: the same every time, so nothing jumps between frames. */
export function seeded(n: number): number {
  const h = Math.imul(n + 11, 2654435761) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) % 1000 / 1000;
}

// ---- Pace ----
// Items launch one after another, round and round the list, and never stop (owner request 2026-11-13, "I don't want
// there to be really any pauses"). They land on a beat: each speed has its own pattern inside a two-second bar.

export const BAR_MS = 2000;
/** How long a drop is in the air. */
export const FALL_MS = 640;

export interface Pace {
  /** When drops leave inside each bar, in sixteenths of it. */
  beat: number[];
  /** Every how many items gets a card, so a card stays long enough to read at any speed. */
  every: number;
  /** How many ants run round the tray. */
  ants: number;
  /** How many bars there are between two bursts of the pot. */
  burst: number;
  /** How high a landing throws the comb, as a share of a cell. */
  wave: number;
  /** How long the comb takes to turn once. */
  turnMs: number;
  /** How many droplets a landing splashes. */
  splash: number;
}

export const PACES: Record<VizSpeed, Pace> = {
  upbeat: { beat: [0, 2, 5, 8, 10, 13], every: 1, ants: 7, burst: 2, wave: 0.3, turnMs: 32000, splash: 7 },
  chaotic: { beat: [0, 1, 3, 4, 6, 8, 9, 11, 12, 14], every: 2, ants: 12, burst: 1, wave: 0.44, turnMs: 21000, splash: 9 },
  wild: { beat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], every: 3, ants: 20, burst: 0.5, wave: 0.56, turnMs: 13000, splash: 11 },
};

const STEP_MS = BAR_MS / 16;

/** When launch number `k` (0, 1, 2, ... counted round and round the list, so item `k % n`) leaves, in ms from the start. */
export const launchAt = (k: number, { beat }: Pace): number => Math.floor(k / beat.length) * BAR_MS + beat[k % beat.length] * STEP_MS;

/** How many launches have left by `t`. Ask it about `t - FALL_MS` for how many have landed. */
export function landedBy(t: number, { beat }: Pace): number {
  if (t < 0) return 0;
  const bars = Math.floor(t / BAR_MS);
  return bars * beat.length + beat.filter((b) => b * STEP_MS <= t - bars * BAR_MS).length;
}

const LAP_MIN = 24;
/** How many landings fill the comb before it empties and starts again: once round the list, or a few rounds of a short one. */
export const lapOf = (n: number): number => n * Math.ceil(LAP_MIN / n);

// ---- The comb ----

/** How many rings of cells there are round the middle. */
const RINGS = 6;
/** The stage looks down on the tray at a slant: its height is this share of its width. */
export const TILT = 0.62;
/** The wooden tray's half width, as a share of the comb's (with its shadow). */
export const TRAY = 1.09;

export interface CombCell {
  /** Its middle, in cell sizes from the middle of the comb, before the comb turns. */
  x: number;
  y: number;
  /** Which group it belongs to (-1 with no groups). */
  group: number;
}

/**
 * The cells of a comb shared by `groups` groups: each has its own slice, side by side. `of[g]` lists the cells of
 * group `g` in the order they fill (scattered over the slice), and `mid[g]` is the angle of the middle of the slice.
 */
export function combCells(groups: number): { cells: CombCell[]; of: number[][]; mid: number[] } {
  const spots: { x: number; y: number; angle: number }[] = [];
  for (let a = -RINGS; a <= RINGS; a++) {
    for (let b = Math.max(-RINGS, -a - RINGS); b <= Math.min(RINGS, -a + RINGS); b++) {
      if (Math.max(Math.abs(a), Math.abs(b), Math.abs(a + b)) <= 1) continue; // the pot stands here
      const x = Math.sqrt(3) * (a + b / 2);
      const y = 1.5 * b;
      spots.push({ x, y, angle: (Math.atan2(y, x) + TAU) % TAU });
    }
  }
  spots.sort((p, q) => p.angle - q.angle);
  const cells = spots.map(({ x, y }, i): CombCell => ({ x, y, group: groups ? Math.floor((i * groups) / spots.length) : -1 }));
  const of = Array.from({ length: groups }, (_, g) =>
    cells
      .flatMap((c, i) => (c.group === g ? [i] : []))
      .map((cell, j) => ({ cell, order: seeded(j * 7 + g) }))
      .sort((p, q) => p.order - q.order)
      .map((c) => c.cell),
  );
  return { cells, of, mid: of.map((_, g) => ((g + 0.5) / groups) * TAU) };
}

// ---- Where everything stands ----

/** The most cards at a time (owner request 2026-12-30: "only 4 items come up at a time, can it be up to 8?"). */
export const CARD_PLACES = 8;
const CARD_H = 44;

export interface CombLayout {
  w: number;
  /** The bottom of the comb's part of the stage (on a phone the cards stand under it). */
  floor: number;
  /** A small stage: the cards stand in two columns under the comb, and names are short. */
  small: boolean;
  /** The middle of the comb, its half width and the size of one cell. */
  cx: number;
  cy: number;
  rx: number;
  cell: number;
  cardW: number;
  cardH: number;
  /** The eight places for cards: the middle of each one's top edge. */
  places: { x: number; y: number }[];
}

/** The smallest stage height that has room for both the comb and the cards under it. */
const UNDER_MIN_H = 464;

/** Where the comb and the cards stand on a stage `w` by `h`. */
export function combLayout(w: number, h: number): CombLayout {
  const small = w < 620 && h >= UNDER_MIN_H;
  const cardH = CARD_H;
  const cardW = small ? Math.min(172, (w - 30) / 2) : Math.min(186, w * 0.235 - 8);
  const floor = small ? h - 4 * (cardH + 12) - 14 : h;
  const top = small ? 74 : Math.min(172, h * 0.3); // room for the drops coming in, and on a computer for the top cards
  const foot = small ? 40 : Math.min(74, h * 0.16); // and for the names in front
  const tall = floor - top - foot;
  const rx = Math.max(40, Math.min(w * (small ? 0.43 : 0.41), tall / (2 * TILT)));
  const cell = rx / (Math.sqrt(3) * (RINGS + 0.6));
  const cx = w / 2;
  const cy = top + rx * TILT + Math.max(0, tall - rx * 2 * TILT) * 0.62;
  const gap = cell * 2.3;
  const pot = cy - cell * 1.1;
  const right = cx + gap + cardW / 2;
  const left = cx - gap - cardW / 2;
  const high = clamp((pot - 2 * cardH - 10) / 62, 0, 1); // on a very short stage the top cards move up, clear of the ones beside the pot
  const places = small
    ? Array.from({ length: CARD_PLACES }, (_, i) => ({ x: cx + (i % 2 ? 1 : -1) * (cardW / 2 + 5), y: floor + 6 + Math.floor(i / 2) * (cardH + 12) }))
    : [
        // Scattered over the back of the comb and on both sides of the pot; one card after another goes to a far-off place.
        { x: w * 0.14, y: 26 * high },
        { x: right, y: pot - cardH - 6 },
        { x: w * 0.62, y: 20 * high },
        { x: left - 14, y: pot + 14 },
        { x: w * 0.38, y: 62 * high },
        { x: right + 16, y: pot + 12 },
        { x: w * 0.86, y: 58 * high },
        { x: left, y: pot - cardH - 8 },
      ];
  return { w, floor, small, cx, cy, rx, cell, cardW, cardH, places };
}

// ---- Cards ----

/** A card stays this long, unless a newer one needs its place. */
export const CARD_LIFE_MS = 3200;
/** How long a card takes to leave. */
export const CARD_LEAVE_MS = 170;

export interface LiveCard {
  /** Which item it shows. */
  index: number;
  place: number;
  at: number;
  until: number;
}

/** Whether launch `k` of a list of `n` gets a card when every `every`th does: it starts one further on each time round, so every item has its turn. */
export const showsCard = (k: number, n: number, every: number): boolean => ((k % n) + Math.floor(k / n)) % every === 0;

/** The cards once item `index` has landed at `at`: it takes the first free place, or the place of the oldest card. An item already showing gets no second card. */
export function dealCard(cards: LiveCard[], index: number, at: number): LiveCard[] {
  const live = cards.filter((c) => c.until > at);
  if (live.some((c) => c.index === index)) return live;
  const holder = new Map(live.map((c) => [c.place, c])); // the newest card of each place
  let place = 0;
  while (place < CARD_PLACES && holder.has(place)) place++;
  const oldest = place < CARD_PLACES ? undefined : [...holder.values()].reduce((a, b) => (b.at < a.at ? b : a));
  const rest = live.map((c) => (c === oldest ? { ...c, until: Math.min(c.until, at + CARD_LEAVE_MS) } : c));
  return [...rest, { index, place: oldest?.place ?? place, at, until: at + CARD_LIFE_MS }];
}

// ---- The pot ----

/** How often the pot bursts, and how long the pieces fly: never into the next burst. */
export function potBurst({ burst }: Pace): { every: number; lasts: number } {
  const every = BAR_MS * burst;
  return { every, lasts: Math.min(1250, every) };
}

/** The label on a pot `pot` in size, for a count `em` wide (as a share of its font size): never smaller than the number on it, which is never too small to read. */
export function potLabel(pot: number, em: number): { font: number; w: number; h: number } {
  const font = Math.max(12, pot * 0.46);
  return { font, w: Math.max(pot * 1.12, font * (em + 0.6)), h: Math.max(pot * 0.54, font * 1.15) };
}

// ---- Names ----

/** The height of a name's pill. */
export const NAME_H = 26;
/** The room kept between names, and between a name and the edge of the stage. */
const NAME_GAP = 3;
const EDGE = 8;

/**
 * The middle of each name's pill, for pills `widths` wide standing round the tray at `angles` (0 is the right, a
 * quarter turn is the front). A name stands just outside the tray and is kept on the stage; names that would touch
 * are moved apart, up and down.
 */
export function placeNames(widths: number[], angles: number[], g: CombLayout): { x: number; y: number }[] {
  const at = widths.map((w, i) => {
    const sin = Math.sin(angles[i]);
    return {
      x: clamp(g.cx + Math.cos(angles[i]) * (g.rx * 1.1 + w * 0.42), w / 2 + EDGE, g.w - w / 2 - EDGE),
      y: g.cy + sin * (g.rx * TILT * 1.08 + (g.small ? 18 : 24)) + (sin > 0 ? g.cell * 0.5 + 10 : g.cell * 0.2),
    };
  });
  const keep = (y: number) => clamp(y, NAME_H / 2 + 2, g.floor - NAME_H / 2 - 2);
  for (const p of at) p.y = keep(p.y);
  // simple: each pair that touches is pushed apart a little, over and over; 16 names on a phone settle well inside 200 rounds, and a usual list in a few.
  for (let round = 0; round < 200; round++) {
    let moved = false;
    for (let i = 0; i < at.length; i++) {
      for (let j = i + 1; j < at.length; j++) {
        const [p, q] = at[i].y <= at[j].y ? [at[i], at[j]] : [at[j], at[i]];
        const short = NAME_H + NAME_GAP - (q.y - p.y);
        if (short <= 0.5 || Math.abs(p.x - q.x) >= (widths[i] + widths[j]) / 2 + NAME_GAP) continue;
        p.y = keep(p.y - short / 2);
        q.y = keep(q.y + short / 2);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return at;
}

/** The most characters of a board name that are ever measured or drawn. */
export const MAX_LABEL_CHARS = 60;

/** The most of a first word that is kept when a name has to be cut right back. */
const FIRST_WORD_KEEP = 8;

/**
 * The name cut to fit `room` pixels: the whole name when it fits; otherwise at most MAX_LABEL_CHARS characters
 * (so a huge pasted name costs the same as a short one), then the longest start that fits followed by an
 * ellipsis, found by halving rather than one character at a time. It is never cut below the first word (at
 * most FIRST_WORD_KEEP letters of it), so a real name is never empty or just an ellipsis, even in a tight
 * spot. `measure` is the canvas's measureText width.
 */
export function fitLabel(name: string, room: number, measure: (text: string) => number): string {
  const full = name.length > MAX_LABEL_CHARS ? `${name.slice(0, MAX_LABEL_CHARS)}…` : name;
  if (measure(full) <= room) return full;
  let lo = 0; // `lo` characters plus an ellipsis is the best known fit (just the ellipsis if nothing better)
  let hi = Math.min(name.length, MAX_LABEL_CHARS) - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${name.slice(0, mid)}…`) <= room) lo = mid;
    else hi = mid - 1;
  }
  const first = name.trimStart().split(/\s/)[0].slice(0, FIRST_WORD_KEEP);
  const keep = Math.max(lo, name.length - name.trimStart().length + first.length);
  return keep >= name.trimEnd().length ? name.trimEnd() : `${name.slice(0, keep).trimEnd()}…`;
}
