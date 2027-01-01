import { PALETTE, type Swatch } from '../model/palette';
import { VIZ_HUES, type VizSpeed, type Wedge } from '../model/visualizer';
import { BAR_MS, CARD_LEAVE_MS, FALL_MS, NAME_H, PACES, TILT, combCells, combLayout, dealCard, fitLabel, landedBy, lapOf, launchAt, placeNames, potBurst, potLabel, seeded, showsCard, type LiveCard } from '../model/vizComb';

// Draws the Visualizer's honeycomb on one canvas (owner pick 2027-01-01: the lively honeycomb in the app's own look, in
// place of the purple disc of 2026-11-12). Nothing here touches React state or the board: it is handed the items and
// their groups, and says now and then how many have landed.
// Each item is a drop of honey: it flies in, splashes into a cell of its group's part of the comb (the comb ripples),
// some of it swirls into the pot in the middle, and up to eight items show on cards. Ants run round the tray.
// Where things stand and when they happen is worked out in model/vizComb; this file only draws. The board's dots and the
// light behind the comb are painted once per size into a cached layer, and the glow is one cached sprite: no gradient or
// shadow is made per frame, and nothing here measures or moves the page, so a busy comb costs only canvas work.

/** The most a frame may move the clock, so a tab that was hidden does not jump ahead. */
const MAX_DT_MS = 100;
/** The list beside the comb is told of landings at most this often, so it can be read at any speed. */
const TELL_MS = 320;
/** Where the clock stands still in Calm: the ant is peeking out of the pot, and no beat is landing. */
const CALM_T = 1450;
/** A landing is drawn (splash, ripple, honey running to the pot) for this long. */
const LANDING_MS = 1300;
const TAU = Math.PI * 2;

/** Colors and fonts, read from the app's theme (hex, so they can be mixed). */
export interface Palette {
  dark: boolean;
  /** The dots of the board. */
  dot: string;
  /** What the tray's wood is mixed from: a container with no color of its own. */
  wood: string;
  /** The names' pills, and the words on them. */
  pill: string;
  ink: string;
  honey: string;
  font: string;
  display: string;
}

export function readPalette(el: Element): Palette {
  const style = getComputedStyle(el);
  const get = (name: string) => style.getPropertyValue(name).trim();
  return {
    dark: document.documentElement.dataset.theme === 'dark',
    dot: get('--grid-dot'),
    wood: get('--column-bg'),
    pill: get('--card-bg'),
    ink: get('--ink'),
    honey: get('--honey'),
    font: get('--font'),
    display: get('--display'),
  };
}

const unit = (v: number) => Math.min(1, Math.max(0, v));
const easeOut = (v: number) => 1 - (1 - unit(v)) ** 3;
/** Comes in fast, runs a little past its place and settles on it. */
const spring = (v: number) => 1 + 2.9 * (unit(v) - 1) ** 3 + 1.9 * (unit(v) - 1) ** 2;

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** `a` with a share `k` of `b` mixed in (both `#rrggbb`). */
function mix(a: string, b: string, k: number): string {
  const to = channels(b);
  return `#${channels(a).map((v, i) => Math.round(v + (to[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
const see = (hex: string, alpha: number) => `rgba(${channels(hex).join(', ')}, ${alpha})`;

export interface CombOptions {
  canvas: HTMLCanvasElement;
  wedges: Wedge[];
  /** Each group's name, and the one for a small stage. */
  names: { full: string; short: string }[];
  /** Which group each item lands in, in loop order. */
  slots: number[];
  palette: Palette;
  speed: VizSpeed;
  /** Calm: the comb is full, and nothing moves. */
  still: boolean;
  /** The two lines of each item's card (its text, then "category · board"), in loop order. Plain text. */
  cards: [string, string][];
  /** How many items have landed so far, counted round and round the list. Called when that changes, a few times a second at most. */
  onLanded(total: number): void;
}

/** Starts the comb on the canvas. Returns the function that stops it. */
export function startComb(o: CombOptions): () => void {
  const { canvas, wedges, slots, palette, still } = o;
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};
  const n = slots.length;
  const pace = PACES[o.speed];
  const { dark, honey } = palette;

  const swatches = wedges.map((w): Swatch => PALETTE[VIZ_HUES[w.hue]]);
  const ant = dark ? mix(honey, '#fff6dc', 0.35) : '#3a2614';
  const eye = dark ? '#2a2010' : '#fff6dc';
  const wax = dark ? mix(honey, '#1b1408', 0.55) : mix(honey, '#ffffff', 0.42);
  const wall = dark ? mix(honey, '#1b1408', 0.76) : mix(honey, '#7a4a00', 0.34);
  const cellar = dark ? mix(honey, '#120d05', 0.82) : mix(honey, '#7a4a00', 0.16);
  const honeyEdge = mix(honey, '#7a4a00', 0.35);
  const stream = dark ? honey : mix(honey, '#b36b00', 0.35);
  const sun = see(honey, dark ? 0.055 : 0.2);
  const inCell = swatches.map((s) => mix(s.bg, s.edge, 0.12));
  const wood = dark ? mix(palette.wood, '#8a5a2c', 0.45) : mix(palette.wood, '#b5793c', 0.36);
  const woodEdge = mix(wood, '#000000', 0.2);

  const { cells, of, mid } = combCells(wedges.length);
  // Each item always lands in the same cell: the next one of its group (round again when a group has more items than cells).
  const counted = wedges.map(() => 0);
  const cellOfItem = slots.map((g) => of[g][counted[g]++ % of[g].length]);
  const lap = n ? lapOf(n) : 1;

  // ---- What has happened so far ----
  let t = still ? CALM_T : 0;
  let last = 0;
  let landed = 0;
  let told = 0;
  let toldAt = -Infinity;
  /** How many items of each group have landed since the comb last emptied. */
  const filled = wedges.map(() => 0);
  let cards: LiveCard[] = [];
  let shown = -1;

  // ---- What depends on the size of the stage ----
  let w = 0;
  let h = 0;
  let dpr = 1;
  let g = combLayout(1, 1);
  const base = document.createElement('canvas');
  const fits = new Map<string, string>();
  let names: { text: string; width: number }[] = [];
  /** Where the names are drawn: they slide to where they belong, so two that swap places do not jump. */
  let nameAt: { x: number; y: number }[] = [];

  const titleFont = `600 14px ${palette.font}`;
  const subFont = `400 12.5px ${palette.font}`;
  const nameFont = `600 13px ${palette.font}`;
  const measure = (text: string) => ctx.measureText(text).width;
  /** `text` cut to `room`, in the font that is set now; worked out once. */
  const fit = (text: string, room: number) => {
    const key = `${ctx.font}|${room}|${text}`;
    let cut = fits.get(key);
    if (cut === undefined) fits.set(key, (cut = fitLabel(text, room, measure)));
    return cut;
  };

  /** A soft round light in honey, drawn once and stamped. */
  const glow = document.createElement('canvas');
  glow.width = glow.height = 256;
  const glowCtx = glow.getContext('2d');
  if (glowCtx) {
    const light = glowCtx.createRadialGradient(128, 128, 0, 128, 128, 128);
    light.addColorStop(0, see(honey, 1));
    light.addColorStop(1, see(honey, 0));
    glowCtx.fillStyle = light;
    glowCtx.fillRect(0, 0, 256, 256);
  }
  const lamp = (c: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number) => {
    c.globalAlpha = alpha;
    c.drawImage(glow, x - r, y - r, r * 2, r * 2);
    c.globalAlpha = 1;
  };

  const resize = () => {
    w = Math.max(1, canvas.clientWidth);
    h = Math.max(1, canvas.clientHeight);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = base.width = Math.round(w * dpr);
    canvas.height = base.height = Math.round(h * dpr);
    g = combLayout(w, h);
    fits.clear();
    ctx.font = nameFont;
    // Many boards on a phone: shorter names, so the comb still shows between them.
    const room = g.small && o.names.length > 9 ? w * 0.2 : Math.min(200, w * 0.4);
    names = o.names.map((name) => {
      const text = fit(g.small ? name.short : name.full, room);
      return { text, width: measure(text) + 34 };
    });
    nameAt = [];
    // For the browser tests: canvas text cannot be read from the page.
    canvas.dataset.names = names.map((x) => x.text).join('|');
    canvas.dataset.comb = [g.cx, g.cy, g.rx, w, h].map((v) => Math.round(v)).join(',');
    const b = base.getContext('2d');
    if (!b) return;
    b.setTransform(dpr, 0, 0, dpr, 0, 0);
    b.fillStyle = palette.dot;
    b.beginPath();
    for (let x = 10; x < w; x += 20) for (let y = 10; y < h; y += 20) {
      b.moveTo(x + 1, y);
      b.arc(x, y, 1, 0, TAU);
    }
    b.fill();
    lamp(b, g.cx, g.cy - g.rx * 0.2, g.rx * 1.6, dark ? 0.2 : 0.5);
  };

  // ---- Shapes ----
  const disc = (x: number, y: number, rx: number, ry = rx) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
    ctx.fill();
  };
  const block = (x: number, y: number, bw: number, bh: number, r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, Math.max(0, Math.min(r, bw / 2, bh / 2)));
    ctx.fill();
  };
  /** The outline of a cell: `size` of a full one, lying on the tray (or standing up, with a `tilt` near 1). */
  const hexagon = (x: number, y: number, turn: number, size: number, tilt = TILT) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 6 + (i * Math.PI) / 3 + turn;
      ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * g.cell * size, y + Math.sin(a) * g.cell * size * tilt);
    }
    ctx.closePath();
  };
  const paint = (s: Pick<Swatch, 'bg' | 'edge'>, line: number) => {
    ctx.fillStyle = s.bg;
    ctx.strokeStyle = s.edge;
    ctx.lineWidth = line;
  };
  const fillAndLine = () => {
    ctx.fill();
    ctx.stroke();
  };
  const honeyPaint = { bg: honey, edge: honeyEdge };

  /** Where a cell is on the stage with the comb turned by `spin`. */
  const onStage = (cell: number, spin: number): [number, number] => {
    const c = cells[cell];
    return [g.cx + (c.x * Math.cos(spin) - c.y * Math.sin(spin)) * g.cell, g.cy + (c.x * Math.sin(spin) + c.y * Math.cos(spin)) * g.cell * TILT];
  };

  /** The app's own ant, seen from the side, walking right, with a crumb on its back. Its feet are at 0, 0. */
  const drawAnt = (scale: number, step: number, load: Swatch | undefined) => {
    ctx.save();
    ctx.scale(scale, scale);
    ctx.strokeStyle = ctx.fillStyle = ant;
    ctx.lineCap = 'round';
    ctx.lineWidth = 2.6;
    for (let i = 0; i < 6; i++) {
      const hip = [-9, -1, 7][i % 3];
      const swing = Math.sin(step + i * 2.1);
      ctx.beginPath();
      ctx.moveTo(hip, -10);
      ctx.quadraticCurveTo(hip + swing * 2, -5, hip + swing * 5, -Math.max(0, Math.cos(step + i * 2.1)) * 2.5);
      ctx.stroke();
    }
    disc(-13, -14, 10, 8.6);
    disc(0, -12, 5, 4.6);
    ctx.lineWidth = 1.8;
    const sway = Math.sin(step * 0.5) * 1.5;
    for (const [x, y] of [[23 + sway, -32], [13 + sway, -35]]) {
      ctx.beginPath();
      ctx.moveTo(13, -24);
      ctx.quadraticCurveTo((13 + x) / 2 + 2, -31, x, y);
      ctx.stroke();
      disc(x, y, 2);
    }
    disc(12.5, -17, 9);
    ctx.fillStyle = eye;
    disc(16.5, -18.5, 1.7);
    if (load) {
      // A scarf in the color of what it carries.
      ctx.strokeStyle = load.edge;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(3.5, -18);
      ctx.quadraticCurveTo(3, -11, 7.5, -8.5);
      ctx.stroke();
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(3.5, -14);
      ctx.lineTo(-3 - sway, -9);
      ctx.stroke();
      paint(load, 1.5);
      ctx.beginPath();
      ctx.roundRect(-15, -35, 12, 12, 3.6);
      fillAndLine();
    }
    ctx.restore();
  };

  /** The ants on the far side of the tray, or on the near side. */
  const drawAnts = (near: boolean, hit: number) => {
    for (let i = 0; i < pace.ants; i++) {
      const way = i % 2 ? 1 : -1;
      const a = ((i * TAU) / pace.ants) * 1.03 + way * t * (0.00042 + seeded(i) * 0.00034);
      const front = Math.sin(a);
      if (front > 0 !== near) continue;
      const lane = 0.985 + seeded(i + 5) * 0.07;
      const beat = t * 0.0075 + i * 1.7;
      const hop = still ? 0 : Math.abs(Math.sin(beat)) * g.cell * (0.22 + hit * 0.7);
      ctx.save();
      ctx.translate(g.cx + Math.cos(a) * g.rx * lane, g.cy + g.cell * 0.5 + front * g.rx * TILT * lane - hop);
      if (front * way > 0) ctx.scale(-1, 1);
      if (!still) ctx.rotate(Math.sin(beat) * 0.1);
      drawAnt((g.small ? 0.46 : 0.86) * (0.86 + 0.2 * front), t * 0.034 + i, swatches[i % swatches.length]);
      ctx.restore();
    }
  };

  // ---- One picture ----
  interface Landing {
    k: number;
    age: number;
    cell: number;
    group: number;
    swatch: Swatch;
  }

  const draw = (dt: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(base, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const spin = (t / pace.turnMs) * TAU;
    const size = g.cell;
    /** The beat: a soft thump four times a bar. */
    const thump = Math.exp(-(t % (BAR_MS / 4)) / 150);
    const round = Math.floor((landed - 1) / lap);
    const landings: Landing[] = [];
    if (!still) {
      for (let k = landed - 1; k >= 0; k--) {
        const age = t - FALL_MS - launchAt(k, pace);
        if (age > LANDING_MS) break;
        landings.push({ k, age, cell: cellOfItem[k % n], group: slots[k % n], swatch: swatches[slots[k % n]] });
      }
    }
    const ripples = landings.filter((e) => e.age < 900);
    /** How hard the comb was just hit, 0 to 1. */
    const hit = Math.min(1, ripples.reduce((sum, e) => sum + Math.exp(-e.age / 160), 0) * 0.6);
    const bump = thump * size * 0.1;

    drawRays(thump);
    // The wooden tray gives a little under each beat.
    const tray = (down: number, k: number, color: string) => {
      ctx.fillStyle = color;
      disc(g.cx, g.cy + size * 0.5 + down, g.rx * k, g.rx * TILT * k);
    };
    tray(size * 0.62, 1.09, dark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(90, 64, 10, 0.14)');
    tray(size * 0.32 + bump, 1.07, woodEdge);
    tray(bump, 1.07, wood);
    drawAnts(false, hit);
    drawCells(spin, bump, ripples, landings, round);
    if (round > 0) drawEmptying(spin, t - FALL_MS - launchAt(round * lap, pace));
    for (const e of landings) drawSplash(e, spin);
    drawNames(spin, dt, landings);
    drawAnts(true, hit);
    if (n && !still) for (let k = landed; launchAt(k, pace) <= t; k++) drawDrop(k, spin);
    const pot: [number, number] = [g.cx, g.cy - size * 0.4 + bump];
    const mouth: [number, number] = [pot[0], pot[1] - size * 1.25];
    const gulp = Math.max(0, ...landings.map((e) => drawStream(e, spin, mouth)));
    drawPot(pot, mouth, gulp, thump);
    for (const card of cards) drawCard(card, spin);
  };

  /** Rays of sun turning slowly behind the tray. */
  const drawRays = (thump: number) => {
    ctx.save();
    ctx.translate(g.cx, g.cy);
    ctx.scale(1, 0.8);
    ctx.rotate(-t * 0.00012);
    ctx.fillStyle = sun;
    const far = Math.max(w, h) * 1.2;
    const half = 0.115 + 0.03 * thump;
    for (let i = 0; i < 14; i++) {
      const a = (i * TAU) / 14;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a - half) * far, Math.sin(a - half) * far);
      ctx.lineTo(Math.cos(a + half) * far, Math.sin(a + half) * far);
      ctx.fill();
    }
    ctx.restore();
  };

  /** The comb: every landing sends a wave through it, and the cells of the items that landed are full. */
  const drawCells = (spin: number, bump: number, ripples: Landing[], landings: Landing[], round: number) => {
    const size = g.cell;
    const lift = (i: number) => {
      let v = -bump;
      for (const e of ripples) {
        const away = Math.hypot(cells[i].x - cells[e.cell].x, cells[i].y - cells[e.cell].y);
        if (away < e.age * 0.028) v += Math.cos(e.age / 52 - away * 1.15) * Math.exp(-e.age / 330 - away / 5.5) * pace.wave * size;
      }
      return Math.max(-size * 0.95, Math.min(size * 0.6, v));
    };
    /** The full cells, with how long ago each was last landed in. */
    const full = new Map<number, number>();
    of.forEach((mine, group) => mine.slice(0, filled[group]).forEach((cell) => full.set(cell, Infinity)));
    for (const e of landings) if (Math.floor(e.k / lap) === round && e.age < (full.get(e.cell) ?? 0)) full.set(e.cell, e.age);
    const seen = cells
      .map((_, i) => {
        const [x, y] = onStage(i, spin);
        return { i, x, y, top: y + lift(i) };
      })
      .sort((p, q) => p.y - q.y);
    ctx.fillStyle = wall;
    for (const c of seen) {
      hexagon(c.x, c.top + size * 0.5, spin, 1.02);
      ctx.fill();
    }
    for (const c of seen) {
      ctx.fillStyle = wax;
      hexagon(c.x, c.top, spin, 1.02);
      ctx.fill();
      ctx.fillStyle = cellar;
      hexagon(c.x, c.top + size * 0.05, spin, 0.8);
      ctx.fill();
      const age = full.get(c.i);
      if (age === undefined) continue;
      const fresh = age < 700;
      ctx.fillStyle = inCell[cells[c.i].group];
      hexagon(c.x, c.top - (fresh ? Math.exp(-age / 170) * size * 0.3 : 0), spin, fresh ? 0.8 * (1 + 0.5 * Math.exp(-age / 150) * Math.cos(age / 48)) : 0.8);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.beginPath();
      ctx.ellipse(c.x - size * 0.24, c.top - size * 0.2 * TILT - size * 0.08, size * 0.2, size * 0.09, -0.4, 0, TAU);
      ctx.fill();
    }
  };

  /** The comb is full and starts again: every full cell jumps off it. */
  const drawEmptying = (spin: number, since: number) => {
    if (since >= 1100) return;
    of.forEach((mine, group) => {
      mine.slice(0, wedges[group].count).forEach((cell, j) => {
        const [x, y] = onStage(cell, spin);
        const r = seeded(j * 13 + group * 7);
        const v = unit((since / 1100 - r * 0.18) / 0.82);
        ctx.globalAlpha = 1 - v ** 3;
        paint(swatches[group], 1.5);
        hexagon(x + (x - g.cx) * v * 0.7, y - g.cell * (16 * v * (1.15 - v) * (1 + r)), spin + v * 9 * (r - 0.5), 0.8 - 0.25 * v, TILT + (1 - TILT) * Math.abs(Math.sin(v * 6 + r * 5)));
        fillAndLine();
      });
    });
    ctx.globalAlpha = 1;
  };

  /** Two rings and a crown of droplets where an item lands. */
  const drawSplash = (e: Landing, spin: number) => {
    const size = g.cell;
    const [x, y] = onStage(e.cell, spin);
    if (e.age < 520) {
      const u = e.age / 520;
      ctx.globalAlpha = 1 - u;
      ctx.strokeStyle = dark ? '#fff3cf' : '#ffffff';
      for (const wait of [0, 0.22]) {
        const v = unit((u - wait) / (1 - wait));
        if (v <= 0) continue;
        ctx.lineWidth = (g.small ? 2.5 : 4) * (1 - v) + 0.5;
        const r = size * (0.7 + easeOut(v) * 2.6);
        ctx.beginPath();
        ctx.ellipse(x, y, r, r * TILT, 0, 0, TAU);
        ctx.stroke();
      }
    }
    if (e.age < 680) {
      const u = e.age / 680;
      ctx.globalAlpha = unit((1 - u) * 3);
      for (let j = 0; j < pace.splash; j++) {
        const r = seeded(e.k * 17 + j * 5);
        const a = (j / pace.splash) * TAU + r * 2;
        paint(j % 3 ? e.swatch : honeyPaint, 1.2);
        ctx.beginPath();
        ctx.arc(x + Math.cos(a) * size * (1.2 + r * 2.8) * u * 1.3, y + Math.sin(a) * size * (1 + r) * u * TILT - size * (5 + r * 6) * u * (1 - u * 1.05), size * (0.1 + 0.13 * seeded(j + e.k * 3)) * (1 - u * 0.45), 0, TAU);
        fillAndLine();
      }
    }
    ctx.globalAlpha = 1;
  };

  /** The names round the tray: one jumps and takes its color when something lands in its part. */
  const drawNames = (spin: number, dt: number, landings: Landing[]) => {
    const want = placeNames(names.map((x) => x.width), mid.map((a) => a + spin), g);
    const follow = 1 - Math.exp(-dt / 140);
    nameAt = want.map((to, i) => {
      const from = nameAt[i] ?? to;
      return { x: from.x + (to.x - from.x) * follow, y: from.y + (to.y - from.y) * follow };
    });
    names.forEach(({ text, width }, i) => {
      const s = swatches[i];
      const age = landings.find((e) => e.group === i)?.age ?? Infinity;
      const up = age < 450 ? Math.sin((age / 450) * Math.PI) * (1 - age / 450) : 0;
      const lit = age < 260;
      const scale = 1 + up * 0.35;
      ctx.save();
      ctx.translate(Math.max((width * scale) / 2 + 8, Math.min(w - (width * scale) / 2 - 8, nameAt[i].x)), nameAt[i].y - up * 22);
      ctx.scale(scale, scale);
      ctx.fillStyle = lit ? s.bg : palette.pill;
      block(-width / 2, -NAME_H / 2, width, NAME_H, NAME_H / 2);
      paint(s, 1.5);
      ctx.beginPath();
      ctx.arc(14 - width / 2, 0, 5, 0, TAU);
      fillAndLine();
      ctx.fillStyle = lit ? s.text : palette.ink;
      ctx.font = nameFont;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 25 - width / 2, 0.5);
      ctx.restore();
    });
  };

  /** A drop flying in from above or from a side on a curve, with little ones behind it. */
  const drawDrop = (k: number, spin: number) => {
    const u = (t - launchAt(k, pace)) / FALL_MS;
    const s = swatches[slots[k % n]];
    const to = onStage(cellOfItem[k % n], spin);
    const size = g.cell * (0.3 + seeded(k * 7) * 0.24);
    const from = seeded(k * 3 + 1);
    const sideways = from < 0.24 || from > 0.76;
    const x0 = from < 0.24 ? -40 : from > 0.76 ? w + 40 : w * (from * 1.9 - 0.45);
    const y0 = sideways ? h * (0.04 + seeded(k * 5) * 0.32) : -50;
    const at = (v: number): [number, number] => [x0 + (to[0] - x0) * v * (0.55 + 0.45 * v), y0 + (to[1] - y0) * v * v - Math.sin(Math.PI * v) * h * (sideways ? 0.16 : 0.02)];
    ctx.fillStyle = s.bg;
    for (let j = 3; j > 0; j--) {
      const v = u - j * 0.055;
      if (v > 0) disc(...at(v), size * (0.62 - j * 0.13));
    }
    const [x, y] = at(u);
    const [bx, by] = at(Math.max(0, u - 0.03));
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(y - by, x - bx) - Math.PI / 2);
    paint(s, 1.8);
    ctx.beginPath();
    ctx.moveTo(0, -size * 2.9);
    ctx.bezierCurveTo(size * 0.3, -size * 1.4, size, -size * 0.8, size, 0);
    ctx.arc(0, 0, size, 0, Math.PI);
    ctx.bezierCurveTo(-size, -size * 0.8, -size * 0.3, -size * 1.4, 0, -size * 2.9);
    fillAndLine();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
    disc(-size * 0.35, -size * 0.05, size * 0.24);
    ctx.restore();
  };

  /** Honey swirling from the cell up into the pot. Gives how much of it is just going in, 0 to 1. */
  const drawStream = (e: Landing, spin: number, mouth: [number, number]): number => {
    const size = g.cell;
    const [x, y] = onStage(e.cell, spin);
    let gulp = 0;
    ctx.lineCap = 'round';
    for (let j = 0; j < 6; j++) {
      const u = (e.age - 120 - j * 45) / 860;
      if (u <= 0 || u >= 1) continue;
      const r = seeded(e.k * 5 + j);
      const turn = (j % 2 ? 1 : -1) * (1.6 + r * 2.4);
      const at = (v: number): [number, number] => {
        const p = unit(v);
        const along = p * p * (3 - 2 * p);
        const dx = (x - mouth[0]) * (1 - along);
        const dy = ((y - mouth[1]) / TILT) * (1 - along);
        const a = turn * along;
        return [mouth[0] + dx * Math.cos(a) - dy * Math.sin(a), mouth[1] + (dx * Math.sin(a) + dy * Math.cos(a)) * TILT - Math.sin(Math.PI * p) * size * (1.6 + r * 3)];
      };
      ctx.strokeStyle = j % 2 ? e.swatch.edge : stream;
      ctx.lineWidth = size * 0.15;
      ctx.globalAlpha = 0.75;
      ctx.beginPath();
      for (let i = 0; i <= 5; i++) ctx[i ? 'lineTo' : 'moveTo'](...at(u - 0.15 + i * 0.03));
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.fillStyle = dark ? '#fff6dc' : '#fffaf0';
      disc(...at(u), size * 0.13);
      gulp = Math.max(gulp, (u - 0.82) / 0.18);
    }
    return gulp;
  };

  /** The honey pot with the count on it: an ant peeks out, and it bursts on the beat. */
  const drawPot = (pot: [number, number], mouth: [number, number], gulp: number, thump: number) => {
    const size = g.cell * 1.35;
    const { every, lasts } = potBurst(pace);
    const since = t % every;
    const grow = 1 + 0.09 * gulp + 0.05 * thump;
    ctx.save();
    ctx.translate(pot[0], pot[1] + size * 0.55);
    if (!still) ctx.rotate(Math.sin(t * 0.011) * 0.05);
    ctx.scale(grow, 2 - grow);
    lamp(ctx, 0, -size, size * 2.6, dark ? 0.4 : 0.6);
    drawPeekingAnt(size, Math.sin(unit((since - every * 0.35) / (every * 0.5)) * Math.PI));
    ctx.fillStyle = dark ? '#a86b32' : '#8a5426';
    ctx.beginPath();
    ctx.moveTo(-size * 0.72, -size * 1.35);
    ctx.bezierCurveTo(-size * 1.35, -size * 0.9, -size * 1.1, 0, -size * 0.55, 0);
    ctx.lineTo(size * 0.55, 0);
    ctx.bezierCurveTo(size * 1.1, 0, size * 1.35, -size * 0.9, size * 0.72, -size * 1.35);
    ctx.fill();
    ctx.fillStyle = honey;
    block(-size * 0.82, -size * 1.58, size * 1.64, size * 0.34, size * 0.17);
    [[-0.5, 0.4], [-0.1, 0.7], [0.35, 0.3]].forEach(([x, long], i) => block(size * x - size * 0.12, -size * 1.4, size * 0.24, size * (long + 0.14 * Math.sin(t * 0.006 + i * 2)), size * 0.12));
    const count = String(landed ? Math.min(n, ((landed - 1) % lap) + 1) : 0);
    ctx.font = `700 100px ${palette.display}`;
    const label = potLabel(size, measure(count) / 100);
    ctx.fillStyle = dark ? '#fbf6e6' : '#fff6dc';
    block(-label.w / 2, -size * 0.49 - label.h / 2, label.w, label.h, size * 0.12);
    ctx.fillStyle = '#3a2614';
    ctx.font = `700 ${label.font}px ${palette.display}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(count, 0, -size * 0.475);
    ctx.restore();
    if (still || t <= every || since >= lasts || !swatches.length) return;
    const u = since / lasts;
    ctx.globalAlpha = unit((1 - u) * 3);
    for (let j = 0; j < 26; j++) {
      const r = seeded(j * 11 + Math.floor(t / every));
      const a = (j / 26) * TAU + r;
      paint(j % 4 ? swatches[j % swatches.length] : honeyPaint, 1.4);
      hexagon(mouth[0] + Math.cos(a) * g.rx * (0.35 + r * 0.6) * easeOut(u), mouth[1] + Math.sin(a) * g.rx * 0.3 * easeOut(u) - g.cell * (20 + r * 12) * u * (1 - u * 1.05), u * 8 * (r - 0.5), 0.24 + 0.2 * seeded(j), 0.35 + 0.65 * Math.abs(Math.sin(u * 9 + j)));
      fillAndLine();
    }
    ctx.globalAlpha = 1;
  };

  const drawPeekingAnt = (size: number, peek: number) => {
    if (peek <= 0.02) return;
    const e = g.cell / 20;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-size * 2, -size * 4, size * 4, size * 2.55); // only what is above the rim of the pot
    ctx.clip();
    ctx.translate(0, -size * 1.05 - peek * size * 0.75);
    ctx.fillStyle = ctx.strokeStyle = ant;
    ctx.lineCap = 'round';
    disc(0, 0, 11 * e);
    ctx.lineWidth = 2.2 * e;
    for (const side of [-1, 1]) {
      const sway = Math.sin(t * 0.02 + side) * 2 * e;
      ctx.beginPath();
      ctx.moveTo(side * 4 * e, -9 * e);
      ctx.quadraticCurveTo(side * 5 * e, -17 * e, side * 10 * e + sway, -20 * e);
      ctx.stroke();
      disc(side * 10 * e + sway, -20 * e, 2.4 * e);
    }
    ctx.fillStyle = ctx.strokeStyle = eye;
    for (const side of [-1, 1]) disc(side * 4.2 * e, -1.5 * e, 2.1 * e);
    ctx.lineWidth = 1.6 * e;
    ctx.beginPath();
    ctx.arc(0, 2.5 * e, 3.4 * e, 0.3, 2.84);
    ctx.stroke();
    ctx.restore();
  };

  /** An item's card, in its group's color like a colored card on the board: it leaps out of its cell and bounces into its place. */
  const drawCard = (c: LiveCard, spin: number) => {
    const age = t - c.at;
    if (age < 0 || c.until <= t) return;
    const s = swatches[slots[c.index]];
    const [title, sub] = o.cards[c.index];
    const place = g.places[c.place];
    const [x, y] = onStage(cellOfItem[c.index], spin);
    const go = spring(age / 430);
    const leave = unit((c.until - t) / CARD_LEAVE_MS);
    const key = Math.round(c.at);
    const { cardW, cardH } = g;
    const cx = Math.max(cardW / 2 + 6, Math.min(w - cardW / 2 - 6, x + (place.x - x) * go));
    const top = Math.max(7, y + (place.y - y) * go - Math.sin(Math.PI * unit(age / 430)) * g.cell * 1.4 + Math.sin(t * 0.0125 + c.place * 1.9) * 1.6);
    ctx.save();
    ctx.globalAlpha = unit(age / 110) * leave;
    ctx.translate(cx, top + cardH / 2);
    ctx.rotate((seeded(key * 3 + 2) - 0.5) * 0.13 + Math.sin(age / 95) * Math.exp(-age / 420) * 0.1);
    const scale = (0.35 + 0.65 * go) * (0.8 + 0.2 * leave);
    ctx.scale(scale, scale);
    ctx.fillStyle = dark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(52, 40, 14, 0.13)';
    block(-cardW / 2, -cardH / 2 + 4, cardW, cardH, 12);
    ctx.fillStyle = s.bg;
    block(-cardW / 2, -cardH / 2, cardW, cardH, 12);
    ctx.fillStyle = s.text;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.font = titleFont;
    ctx.fillText(fit(title, cardW - 22), -cardW / 2 + 11, -3);
    ctx.font = subFont;
    ctx.fillText(fit(sub, cardW - 22), -cardW / 2 + 11, 14);
    ctx.restore();
  };

  // ---- The clock ----
  const land = (k: number) => {
    if (k % lap === 0) filled.fill(0);
    if (k % lap < n) filled[slots[k % n]]++;
    if (!still && showsCard(k, n, pace.every)) cards = dealCard(cards, k % n, launchAt(k, pace) + FALL_MS);
  };

  let raf = 0;
  const frame = (now: number) => {
    const dt = last ? Math.min(MAX_DT_MS, now - last) : 0;
    last = now;
    if (!still) t += dt;
    const total = still || !n ? n : landedBy(t - FALL_MS, pace);
    while (landed < total) land(landed++);
    cards = cards.filter((c) => c.until > t);
    const count = cards.filter((c) => c.until - t > CARD_LEAVE_MS).length;
    if (count !== shown) canvas.dataset.cards = String((shown = count)); // for the browser tests, like the names
    if (landed !== told && now - toldAt >= TELL_MS) {
      told = landed;
      toldAt = now;
      o.onLanded(landed);
    }
    draw(dt);
    // Calm: nothing moves, so the picture is drawn once and the loop ends (a resize draws it once more).
    raf = still ? 0 : requestAnimationFrame(frame);
  };
  const redraw = () => {
    resize();
    if (!raf) raf = requestAnimationFrame(frame);
  };

  redraw();
  const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(redraw);
  watch?.observe(canvas);
  // Words drawn before the app's fonts were in are drawn again in them.
  document.fonts?.addEventListener('loadingdone', redraw);

  return () => {
    cancelAnimationFrame(raf);
    watch?.disconnect();
    document.fonts?.removeEventListener('loadingdone', redraw);
  };
}
