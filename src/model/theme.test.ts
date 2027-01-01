import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AUTO_COLOUR_ORDER, BOLD_KEYS, COLOR_KEYS, COLUMN_DEFAULT, PALETTE } from './palette';
import { COLOR_THEMES, COLOR_THEME_KEY, DARK_COLUMN_DEFAULT, DARK_PALETTE, DARK_INK, startingColorTheme, startingTheme, swatchFor } from './theme';

/** WCAG contrast ratio between two #RRGGBB colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('starting theme', () => {
  it('uses the choice saved on this device', () => {
    expect(startingTheme('dark', false)).toBe('dark');
    expect(startingTheme('light', true)).toBe('light');
  });

  it("with no saved choice (or a broken one), follows the computer's setting", () => {
    expect(startingTheme(null, true)).toBe('dark');
    expect(startingTheme(null, false)).toBe('light');
    expect(startingTheme('purple', true)).toBe('dark');
    expect(startingTheme('', false)).toBe('light');
  });
});

describe('column colours in dark mode', () => {
  it('light mode uses the usual pastels', () => {
    for (const key of COLOR_KEYS) expect(swatchFor(key, 'light')).toBe(PALETTE[key]);
    expect(swatchFor(null, 'light')).toBe(COLUMN_DEFAULT);
  });

  it('dark mode uses a deep shade of every colour, keeping its name', () => {
    for (const key of COLOR_KEYS) {
      expect(swatchFor(key, 'dark')).toBe(DARK_PALETTE[key]);
      expect(DARK_PALETTE[key].label).toBe(PALETTE[key].label);
    }
    expect(swatchFor(null, 'dark')).toBe(DARK_COLUMN_DEFAULT);
  });

  it('every dark colour is different, dark, and readable with the light text (WCAG AA; owner picked Option B)', () => {
    const bgs = COLOR_KEYS.map((k) => DARK_PALETTE[k].bg.toLowerCase());
    expect(new Set(bgs).size).toBe(COLOR_KEYS.length);
    // An uncoloured column's fill is a CSS variable, set by each colour theme (checked with the themes below).
    expect(DARK_COLUMN_DEFAULT).toMatchObject({ bg: 'var(--column-bg)', text: DARK_INK });
    // Option B's vibrant jewel fills keep WCAG AA (>= 4.5:1) for title/body text and >= 3:1 for borders.
    for (const key of COLOR_KEYS) {
      const s = DARK_PALETTE[key];
      expect(contrast(DARK_INK, s.bg), `${key} ink on bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.text, s.bg), `${key} text on bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.edge, DARK_CANVAS), `${key} edge on canvas`).toBeGreaterThanOrEqual(3);
      expect(contrast('#000000', s.bg), `${key} stays dark`).toBeLessThan(3.5); // genuinely dark, not a light pastel
    }
  });
});

/** Dark mode's canvas and card backgrounds (--canvas and --card-bg). */
const DARK_CANVAS = '#211810';
const DARK_CARD = '#32261a';

/** CSS color-mix(in srgb, a p, b): the share p of a, the rest b. */
function mix(a: string, b: string, p: number) {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map((i) => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('');
}

describe('bold colours (owner request, 2026-10-15)', () => {
  const PASTELS = ['butter', 'sand', 'peach', 'coral', 'rose', 'orchid', 'lavender', 'periwinkle', 'sky', 'aqua', 'teal', 'mint', 'sage', 'lime', 'slate', 'stone'];
  const BOLD = ['tomato', 'tangerine', 'sunflower', 'grass', 'emerald', 'ocean', 'violet', 'magenta'];

  it('has the 16 pastels, clearly coloured since Honey Block (2026-12-26), and a third row of 8 bold colours', () => {
    expect([...COLOR_KEYS]).toEqual([...PASTELS, ...BOLD]);
    expect([...BOLD_KEYS]).toEqual(BOLD);
    expect(BOLD_KEYS.map((k) => PALETTE[k].label)).toEqual(['Tomato', 'Tangerine', 'Sunflower', 'Grass', 'Emerald', 'Ocean', 'Violet', 'Magenta']);
    expect(PALETTE.butter).toEqual({ label: 'Butter', bg: '#FADD8D', edge: '#D6B556', text: '#6B4600' });
    expect(PALETTE.stone).toEqual({ label: 'Stone', bg: '#E9E2D6', edge: '#C3BBAE', text: '#3F3B35' });
  });

  it('are vivid and all different, yet readable: column title and its own text', () => {
    const bgs = COLOR_KEYS.map((k) => PALETTE[k].bg.toLowerCase());
    expect(new Set(bgs).size).toBe(COLOR_KEYS.length);
    for (const key of BOLD_KEYS) {
      const s = PALETTE[key];
      expect(contrast('#FFFFFF', s.bg)).toBeGreaterThanOrEqual(1.3); // clearly coloured: the pastels sit near 1.1 to 1.2
      expect(contrast(s.text, s.bg)).toBeGreaterThanOrEqual(7); // hints and icons on the column
    }
  });

  it('dark mode has a vibrant jewel shade of each, readable at WCAG AA (Option B, 2026-12-04)', () => {
    for (const key of BOLD_KEYS) {
      const s = DARK_PALETTE[key];
      expect(s.label).toBe(PALETTE[key].label);
      expect(contrast(DARK_INK, s.bg), `${key} ink on bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.text, s.bg), `${key} text on bg`).toBeGreaterThanOrEqual(4.5);
      // In dark mode (Option B), a card's colored top uses the full swatch fill (100% s.bg) with s.edge as the 3px accent bar.
      expect(contrast(s.edge, DARK_CARD), `${key} top accent bar on card`).toBeGreaterThanOrEqual(3);
    }
  });

  it('dark mode search highlights (--find-mark and --find-current) keep WCAG AA (>= 4.5:1) contrast with light ink', () => {
    const css = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
    const darkBlock = /:root\[data-theme='dark'\]\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
    const parseColor = (name: string) => {
      const raw = new RegExp(`${name}:\\s*([^;]+);`).exec(darkBlock)?.[1]?.trim() ?? '';
      const rgba = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+))?\s*\)/.exec(raw);
      if (rgba) {
        const hex = '#' + [1, 2, 3].map((i) => Number(rgba[i]).toString(16).padStart(2, '0')).join('');
        return { hex, alpha: rgba[4] ? Number(rgba[4]) : 1 };
      }
      return { hex: raw, alpha: 1 };
    };
    for (const token of ['--find-mark', '--find-current']) {
      const { hex, alpha } = parseColor(token);
      expect(hex, `${token} defined in dark mode`).toMatch(/^#[0-9a-f]{6}$/i);
      for (const [surfaceName, bg] of [['card', DARK_CARD], ['column', '#4a3827']] as const) {
        const over = mix(hex, bg, alpha);
        expect(contrast(DARK_INK, over), `dark ${token} on ${surfaceName}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("a column and a card's coloured header keep the colour's own text readable on every colour, light and dark (titles: with the themes below)", () => {
    for (const key of COLOR_KEYS) {
      expect(contrast(PALETTE[key].text, PALETTE[key].bg), `${key} small words, icons and placeholders`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DARK_INK, DARK_PALETTE[key].bg), `dark ${key} card top`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(DARK_PALETTE[key].text, DARK_PALETTE[key].bg), `dark ${key} card top icons`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('Auto-colour hands out the 8 bold colours first, then the pastels, each once', () => {
    expect(AUTO_COLOUR_ORDER.slice(0, 8)).toEqual(['ocean', 'tomato', 'emerald', 'violet', 'sunflower', 'magenta', 'grass', 'tangerine']);
    expect(AUTO_COLOUR_ORDER.slice(8)).toEqual(['sky', 'peach', 'mint', 'lavender', 'butter', 'teal', 'rose', 'lime', 'periwinkle', 'coral', 'aqua', 'orchid', 'sage', 'sand', 'slate', 'stone']);
    expect(new Set(AUTO_COLOUR_ORDER).size).toBe(24);
  });
});

// Colour themes (job 112): each changes the accent and the board's tint; the colours live in styles.css only.
describe('colour themes', () => {
  const css = readFileSync('src/styles.css', 'utf8').replace(
    /^@import\s+['"]([^'"]+)['"];/gm,
    (_, p: string) => readFileSync(`src/${p.replace(/^\.\//, '')}`, 'utf8'),
  );
  const DARK = "\\[data-theme='dark'\\]";
  /** The variables a theme sets in styles.css ('base' = the plain Honey look), for its light or dark version. */
  function vars(root: string, dark: boolean) {
    const sel = root === 'base' ? `:root${dark ? DARK : ''}` : `:root\\[data-color-theme='${root}'\\]${dark ? DARK : ''}`;
    const m = new RegExp(`(?:^|\n)${sel}\\s*\\{([^}]*)\\}`).exec(css);
    expect(m, `${root} ${dark ? 'dark' : 'light'} block`).not.toBeNull();
    const out: Record<string, string> = {};
    for (const [, name, value] of m![1].matchAll(/(--[\w-]+):\s*([^;]+);/g)) out[name] = value.trim();
    return out;
  }

  /** Every color a theme ends up with, as #rrggbb: its own over the plain look's, with var() and color-mix() worked out as the browser does. */
  function look(theme: string, dark: boolean) {
    const v = { ...vars('base', false), ...(dark ? vars('base', true) : {}), ...(theme === 'honey' ? {} : vars(theme, dark)) };
    const hex = (value: string): string => {
      const ref = /^var\((--[\w-]+)\)$/.exec(value);
      if (ref) return hex(v[ref[1]]);
      const mixed = /^color-mix\(in srgb, (\S+) ([\d.]+)%, (\S+)\)$/.exec(value);
      if (mixed && mixed[3] !== 'transparent') return mix(hex(mixed[1]), hex(mixed[3]), Number(mixed[2]) / 100);
      return value === '#000' ? '#000000' : value;
    };
    return Object.fromEntries(Object.entries(v).map(([name, value]) => [name, hex(value)]));
  }

  it('offers Honey (the default) and five more, in this order', () => {
    expect(COLOR_THEMES.map((t) => t.key)).toEqual(['honey', 'ocean', 'forest', 'lavender', 'rose', 'slate']);
    expect(COLOR_THEMES.map((t) => t.label)).toEqual(['Honey', 'Ocean', 'Forest', 'Lavender', 'Rose', 'Slate']);
  });

  it('starts with the choice saved on this device, or Honey for anything else', () => {
    expect(COLOR_THEME_KEY).toBe('note-board:color-theme');
    for (const t of COLOR_THEMES) expect(startingColorTheme(t.key)).toBe(t.key);
    for (const bad of [null, '', 'purple', 'OCEAN', '__proto__']) expect(startingColorTheme(bad)).toBe('honey');
  });

  const others = COLOR_THEMES.filter((t) => t.key !== 'honey');

  it('every other theme has a light and a dark version setting the same colours: a deep shade and a paper of its own, the rest worked out from them', () => {
    const base = Object.keys(vars('base', false));
    for (const t of others) {
      const light = vars(t.key, false);
      const dark = vars(t.key, true);
      expect(Object.keys(dark).sort(), t.key).toEqual(Object.keys(light).sort());
      for (const name of Object.keys(light)) expect(base, `${t.key} ${name}`).toContain(name);
      for (const name of ['--card-bg', '--card-edge', '--ink', '--checkbox', '--danger', '--toolbar-bg', '--honey-ink', '--block']) expect(light, t.key).not.toHaveProperty(name);
      expect(light['--accent']).not.toBe(vars('base', false)['--accent']);
      expect(light['--canvas']).not.toBe(vars('base', false)['--canvas']);
      expect(dark['--canvas']).not.toBe(light['--canvas']);
      expect(dark['--honey'], `${t.key}: one bright color, light and dark`).toBe(light['--honey']);
      expect(light['--column-bg']).not.toBe(vars('base', false)['--column-bg']);
      // Words, pills and tick boxes in the theme's own deep shade; cards, menus and panels on its own paper, in dark mode its own dark (owner pick, 2027-01-01).
      expect(dark['--deep'], `${t.key}: one deep shade, light and dark`).toBe(light['--deep']);
      for (const [v, base] of [[light, vars('base', false)], [dark, vars('base', true)]]) {
        expect(v['--deep']).not.toBe(vars('base', false)['--deep']);
        expect(v['--surface']).not.toBe(base['--surface']);
      }
      expect(look(t.key, false)['--ink']).toBe(light['--deep']);
      for (const d of [false, true]) expect(look(t.key, d)['--card-bg']).toBe(look(t.key, d)['--surface']);
    }
    expect(new Set(others.map((t) => vars(t.key, false)['--accent'])).size).toBe(others.length);
  });

  it('cards and containers rest on the board on one soft shadow, light and dark (owner pick, 2027-01-01: it was flat)', () => {
    for (const dark of [false, true]) {
      const v = { ...vars('base', false), ...(dark ? vars('base', true) : {}) };
      for (const name of ['--shadow-card', '--shadow-container']) {
        expect(v[name], name).toContain('rgb(var(--shadow-ink) /');
        // Softer than a block lifted off the board.
        const strength = (value: string) => Math.max(...[...value.matchAll(/var\(--shadow-ink\) \/ ([\d.]+)\)/g)].map((m) => Number(m[1])));
        expect(strength(v[name]), name).toBeLessThan(strength(v['--shadow-lift']));
      }
    }
  });

  it("the dot shown for each theme is its own honey colour (the toolbar)", () => {
    for (const t of COLOR_THEMES) expect(t.dot.toLowerCase()).toBe(vars(t.key === 'honey' ? 'base' : t.key, false)['--honey'].toLowerCase());
  });

  it('keeps text and buttons readable (WCAG AA, 4.5:1) in every theme, light and dark', () => {
    for (const t of COLOR_THEMES) {
      for (const dark of [false, true]) {
        const v = look(t.key, dark);
        const where = `${t.key} ${dark ? 'dark' : 'light'}`;
        for (const bg of [v['--canvas'], v['--surface'], v['--card-bg'], v['--pill']]) {
          expect(contrast(v['--ink'], bg), `${where} ink on ${bg}`).toBeGreaterThanOrEqual(7);
          for (const soft of ['--ink-soft', '--ink-faint', '--placeholder']) expect(contrast(v[soft], bg), `${where} ${soft} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(v['--accent'], bg), `${where} accent on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(v['--on-accent'], v['--accent']), `${where} New container button`).toBeGreaterThanOrEqual(4.5);
        // The toolbar: the theme's bright color, in dark mode a deep shade of it. The window's own bar is the board's color, and can be told from it.
        const bar = v['--toolbar-bg'];
        expect(bar).toBe(v[dark ? '--column-bg' : '--honey']);
        expect(v['--frame-bg']).toBe(v['--canvas']);
        expect(contrast(v['--canvas'], bar), `${where} window bar beside the toolbar`).toBeGreaterThanOrEqual(1.25); // 1.3 until the owner's warmer board (2027-01-01); the strong color beside the pale one does most of it
        expect(contrast(v['--honey-ink'], v['--honey']), `${where} honey buttons`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--bar-ink'], bar), `${where} toolbar`).toBeGreaterThanOrEqual(7);
        expect(contrast(v['--on-danger'], v['--danger']), `${where} Delete`).toBeGreaterThanOrEqual(4.5);
        // The dark pills and their pictures (honey with dark ones in dark mode).
        expect(contrast(v['--on-block'], v['--block']), `${where} dock words`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--block-icon'], v['--block']), `${where} dock pictures`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--on-phone-bar'], v['--phone-bar']), `${where} phone bar words`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--bar-danger'], v['--phone-bar']), `${where} phone bar red`).toBeGreaterThanOrEqual(4.5);
        // A title on a container or a card top with a color.
        for (const key of COLOR_KEYS) expect(contrast(v['--title-ink'], swatchFor(key, dark ? 'dark' : 'light').bg), `${where} title on ${key}`).toBeGreaterThanOrEqual(dark ? 4.5 : 7);
        // A container with no colour: its title and hints.
        expect(contrast(v['--ink'], v['--column-bg']), `${where} container title`).toBeGreaterThanOrEqual(7);
        expect(contrast(v['--ink-soft'], v['--column-bg']), `${where} container hint`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--accent-soft']), `${where} pressed switches`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--drop-bg']), `${where} drop highlight`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--surface']), `${where} accent text on a panel`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('calendar events not declined are green and readable, light and dark; past ones a paler green (owner request, 2026-11-21)', () => {
    for (const dark of [false, true]) {
      const where = dark ? 'dark' : 'light';
      const v = look('honey', dark);
      for (const name of ['--cal-green', '--cal-green-soft', '--cal-green-ink', '--cal-green-past', '--cal-green-past-edge']) expect(v[name], `${where} ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
      // Week events: the name in ink, the time in soft ink; past ones in soft ink. All-day chips in the green ink.
      expect(contrast(v['--cal-green-ink'], v['--cal-green-soft']), `${where} all-day chip`).toBeGreaterThanOrEqual(4.5);
      // The bar, dot and dashed edge are seen (3:1, WCAG non-text) on the tint and on the panel.
      expect(contrast(v['--cal-green'], v['--cal-green-soft']), `${where} edge on tint`).toBeGreaterThanOrEqual(3);
      for (const t of COLOR_THEMES) {
        const themed = look(t.key, dark);
        const surface = themed['--surface'];
        expect(contrast(themed['--ink'], v['--cal-green-soft']), `${where} ${t.key} name`).toBeGreaterThanOrEqual(7);
        expect(contrast(themed['--ink-soft'], v['--cal-green-soft']), `${where} ${t.key} time`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(themed['--ink-soft'], v['--cal-green-past']), `${where} ${t.key} past event`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--cal-green'], surface), `${where} ${t.key} dot on panel`).toBeGreaterThanOrEqual(3);
        expect(contrast(v['--cal-green-past-edge'], surface), `${where} ${t.key} past dot on panel`).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(v['--cal-green-past-edge'], v['--cal-green-past']), `${where} past edge`).toBeGreaterThanOrEqual(3);
      // Paler than the current green, so the past still reads as faded.
      expect(v['--cal-green-past']).not.toBe(v['--cal-green-soft']);
    }
  });

  it('has the cozy colours the owner picked (2027-01-01), and passes every WCAG AA contrast pair in dark mode', () => {
    const light = look('honey', false);
    const dark = look('honey', true);

    // The ant's brown in place of black, cream paper in place of white, on a board a little warmer than before.
    expect(light['--deep']).toBe('#3a2614');
    for (const name of ['--ink', '--accent', '--accent-ink', '--bar-ink', '--block', '--phone-bar']) expect(light[name], name).toBe('#3a2614');
    for (const name of ['--surface', '--card-bg', '--pill', '--share-bg', '--raised']) expect(light[name], name).toBe('#fffbf1');
    expect(light['--canvas']).toBe('#f7ecd3');
    expect(light['--honey']).toBe('#ffcf3f');
    expect(light['--column-bg']).toBe('#e9d6a9');
    expect(COLUMN_DEFAULT).toMatchObject({ label: 'Default', bg: 'var(--column-bg)', text: 'var(--ink)' });
    expect(PALETTE.tomato).toEqual({ label: 'Tomato', bg: '#FF8C78', edge: '#E8553F', text: '#400A03' });
    expect(PALETTE.ocean).toEqual({ label: 'Ocean', bg: '#6BB8F5', edge: '#2E86D9', text: '#042446' });
    expect(PALETTE.magenta).toEqual({ label: 'Magenta', bg: '#F58BD6', edge: '#D94BB0', text: '#430732' });

    expect(dark['--canvas']).toBe(DARK_CANVAS);
    expect(dark['--card-bg']).toBe(DARK_CARD);
    expect(dark['--surface']).toBe(DARK_CARD);
    expect(dark['--column-bg']).toBe('#4a3827');
    expect(dark['--ink']).toBe('#fbf0dc');
    expect(DARK_INK.toLowerCase()).toBe(dark['--ink'].toLowerCase());
    expect(dark['--accent']).toBe('#ffcf3f');
    expect(dark['--checkbox']).toBe('#2ee092');
    expect(dark['--danger']).toBe('#ff6685');

    // Every pair in job-382 notes.md's contrast table clears WCAG AA (and 7:1 where B keeps AAA).
    expect(contrast(dark['--ink'], dark['--card-bg'])).toBeGreaterThanOrEqual(7);
    expect(contrast(dark['--ink'], dark['--canvas'])).toBeGreaterThanOrEqual(7);
    expect(contrast(dark['--ink'], dark['--surface'])).toBeGreaterThanOrEqual(7);
    expect(contrast(dark['--ink-soft'], dark['--card-bg'])).toBeGreaterThanOrEqual(7);
    expect(contrast(dark['--ink-faint'], dark['--card-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--placeholder'], dark['--card-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--checkbox'], dark['--card-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--danger'], dark['--card-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--danger'], dark['--surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark['--toast-action'], dark['--ink'])).toBeGreaterThanOrEqual(4.5);
    // An unticked box's outline is the ink at 78%: 3:1 against the card, light and dark.
    expect(vars('base', false)['--tick-edge']).toBe('color-mix(in srgb, var(--ink) 78%, transparent)');
    for (const v of [light, dark]) expect(contrast(mix(v['--ink'], v['--card-bg'], 0.78), v['--card-bg'])).toBeGreaterThanOrEqual(3);

    // Dark mode only: a coloured card's top keeps its 3px bright bar.
    expect(css).toMatch(/:root\[data-theme='dark'\]\s+\.card\.tinted:not\(\.collapsed\)\s+\.card-header\s*\{[^}]*border-top:\s*3px solid var\(--tint-edge\);/);
  });
});
