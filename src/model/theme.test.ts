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
    // Uncoloured dark columns keep >= 7:1 AAA contrast with DARK_INK.
    expect(contrast(DARK_INK, DARK_COLUMN_DEFAULT.bg)).toBeGreaterThanOrEqual(7);
    expect(contrast(DARK_COLUMN_DEFAULT.text, DARK_COLUMN_DEFAULT.bg)).toBeGreaterThanOrEqual(7);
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

/** Dark mode's canvas and card backgrounds (--canvas and --card-bg, Option B). */
const DARK_CANVAS = '#161513';
const DARK_CARD = '#262420';

/** CSS color-mix(in srgb, a p, b): the share p of a, the rest b. */
function mix(a: string, b: string, p: number) {
  const ch = (h: string, i: number) => parseInt(h.slice(i, i + 2), 16);
  return '#' + [1, 3, 5].map((i) => Math.round(ch(a, i) * p + ch(b, i) * (1 - p)).toString(16).padStart(2, '0')).join('');
}

describe('bold colours (owner request, 2026-10-15)', () => {
  const PASTELS = ['butter', 'sand', 'peach', 'coral', 'rose', 'orchid', 'lavender', 'periwinkle', 'sky', 'aqua', 'teal', 'mint', 'sage', 'lime', 'slate', 'stone'];
  const BOLD = ['tomato', 'tangerine', 'sunflower', 'grass', 'emerald', 'ocean', 'violet', 'magenta'];

  it('keeps the 16 pastels unchanged and adds a third row of 8 bold colours', () => {
    expect([...COLOR_KEYS]).toEqual([...PASTELS, ...BOLD]);
    expect([...BOLD_KEYS]).toEqual(BOLD);
    expect(BOLD_KEYS.map((k) => PALETTE[k].label)).toEqual(['Tomato', 'Tangerine', 'Sunflower', 'Grass', 'Emerald', 'Ocean', 'Violet', 'Magenta']);
    expect(PALETTE.butter).toEqual({ label: 'Butter', bg: '#FFF3CF', edge: '#EED9A0', text: '#6B4600' });
    expect(PALETTE.stone).toEqual({ label: 'Stone', bg: '#F7F5F1', edge: '#E2DDD4', text: '#3F3B35' });
  });

  it('are vivid and all different, yet readable: column text, its own text, card header tints and placeholders', () => {
    const bgs = COLOR_KEYS.map((k) => PALETTE[k].bg.toLowerCase());
    expect(new Set(bgs).size).toBe(COLOR_KEYS.length);
    for (const key of BOLD_KEYS) {
      const s = PALETTE[key];
      expect(contrast('#FFFFFF', s.bg)).toBeGreaterThanOrEqual(1.3); // clearly coloured: the pastels sit near 1.1 to 1.2
      expect(contrast('#1F1D1A', s.bg)).toBeGreaterThanOrEqual(7); // column title
      expect(contrast(s.text, s.bg)).toBeGreaterThanOrEqual(7); // count, hints and icons on the column
      expect(contrast(mix(s.text, s.bg, 0.8), s.bg)).toBeGreaterThanOrEqual(4.5); // "Container title" placeholder
      expect(contrast('#1F1D1A', mix(s.bg, '#FFFFFF', 0.6))).toBeGreaterThanOrEqual(7); // a card's header tint, with the usual ink
      expect(contrast(s.text, mix(s.bg, '#FFFFFF', 0.6))).toBeGreaterThanOrEqual(4.5); // its icons and title placeholder on the tint
    }
  });

  it('dark mode has a vibrant jewel shade of each, readable at WCAG AA (Option B, 2026-12-04)', () => {
    for (const key of BOLD_KEYS) {
      const s = DARK_PALETTE[key];
      expect(s.label).toBe(PALETTE[key].label);
      expect(contrast(DARK_INK, s.bg), `${key} ink on bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(s.text, s.bg), `${key} text on bg`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(mix(s.text, s.bg, 0.8), s.bg), `${key} placeholder`).toBeGreaterThanOrEqual(4.5);
      // In dark mode (Option B), a card's colored top uses the full swatch fill (100% s.bg) with s.edge as the 3px accent bar.
      expect(contrast(s.edge, DARK_CARD), `${key} top accent bar on card`).toBeGreaterThanOrEqual(3);
    }
  });

  it("a card's header tint keeps ink readable on every colour (light >= 7:1, dark Option B full top >= 4.5:1 AA)", () => {
    for (const key of COLOR_KEYS) {
      expect(contrast('#1F1D1A', mix(PALETTE[key].bg, '#FFFFFF', 0.6))).toBeGreaterThanOrEqual(7);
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

  it('every other theme has a light and a dark version setting the same colours, and leaves cards alone', () => {
    const base = Object.keys(vars('base', false));
    for (const t of others) {
      const light = vars(t.key, false);
      const dark = vars(t.key, true);
      expect(Object.keys(dark).sort(), t.key).toEqual(Object.keys(light).sort());
      for (const name of Object.keys(light)) expect(base, `${t.key} ${name}`).toContain(name);
      for (const name of ['--card-bg', '--card-edge', '--ink', '--checkbox', '--danger']) expect(light, t.key).not.toHaveProperty(name);
      expect(light['--accent']).not.toBe(vars('base', false)['--accent']);
      expect(light['--canvas']).not.toBe(vars('base', false)['--canvas']);
      expect(dark['--canvas']).not.toBe(light['--canvas']);
    }
    expect(new Set(others.map((t) => vars(t.key, false)['--accent'])).size).toBe(others.length);
  });

  it("the dot shown for each theme is its own honey colour (the Share button)", () => {
    for (const t of COLOR_THEMES) expect(t.dot.toLowerCase()).toBe(vars(t.key === 'honey' ? 'base' : t.key, false)['--honey'].toLowerCase());
  });

  it('keeps text and buttons readable (WCAG AA, 4.5:1) in every theme, light and dark', () => {
    for (const t of COLOR_THEMES) {
      for (const dark of [false, true]) {
        const v = { ...vars('base', false), ...(dark ? vars('base', true) : {}), ...(t.key === 'honey' ? {} : vars(t.key, dark)) };
        const where = `${t.key} ${dark ? 'dark' : 'light'}`;
        for (const bg of [v['--canvas'], v['--surface'], v['--toolbar-bg'], v['--card-bg']]) {
          expect(contrast(v['--ink'], bg), `${where} ink on ${bg}`).toBeGreaterThanOrEqual(7);
          expect(contrast(v['--ink-soft'], bg), `${where} soft ink on ${bg}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(v['--accent'], bg), `${where} accent on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(v['--on-accent'], v['--accent']), `${where} New container button`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--honey-ink'], v['--honey']), `${where} Share button`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--accent-soft']), `${where} pressed switches`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--drop-bg']), `${where} drop highlight`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v['--accent-ink'], v['--surface']), `${where} accent text on a panel`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('calendar events not declined are green and readable, light and dark; past ones a paler green (owner request, 2026-11-21)', () => {
    for (const dark of [false, true]) {
      const v = { ...vars('base', false), ...(dark ? vars('base', true) : {}) };
      const where = dark ? 'dark' : 'light';
      for (const name of ['--cal-green', '--cal-green-soft', '--cal-green-ink', '--cal-green-past', '--cal-green-past-edge']) expect(v[name], `${where} ${name}`).toMatch(/^#[0-9a-f]{6}$/i);
      // Week events: the name in ink, the time in soft ink; past ones in soft ink. All-day chips in the green ink.
      expect(contrast(v['--ink'], v['--cal-green-soft']), `${where} name`).toBeGreaterThanOrEqual(7);
      expect(contrast(v['--ink-soft'], v['--cal-green-soft']), `${where} time`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--cal-green-ink'], v['--cal-green-soft']), `${where} all-day chip`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v['--ink-soft'], v['--cal-green-past']), `${where} past event`).toBeGreaterThanOrEqual(4.5);
      // The bar, dot and dashed edge are seen (3:1, WCAG non-text) on the tint and on the panel.
      expect(contrast(v['--cal-green'], v['--cal-green-soft']), `${where} edge on tint`).toBeGreaterThanOrEqual(3);
      for (const t of COLOR_THEMES) {
        const surface = (t.key === 'honey' ? v : { ...v, ...vars(t.key, dark) })['--surface'];
        expect(contrast(v['--cal-green'], surface), `${where} ${t.key} dot on panel`).toBeGreaterThanOrEqual(3);
        expect(contrast(v['--cal-green-past-edge'], surface), `${where} ${t.key} past dot on panel`).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(v['--cal-green-past-edge'], v['--cal-green-past']), `${where} past edge`).toBeGreaterThanOrEqual(3);
      // Paler than the current green, so the past still reads as faded.
      expect(v['--cal-green-past']).not.toBe(v['--cal-green-soft']);
    }
  });

  it('dark mode (Option B, 2026-12-04) uses the vibrant palette and passes every WCAG AA contrast pair while light mode stays unchanged', () => {
    const light = vars('base', false);
    const dark = { ...light, ...vars('base', true) };

    // Light mode stays completely unchanged.
    expect(light['--canvas']).toBe('#f8f5ee');
    expect(light['--toolbar-bg']).toBe('#fffdf8');
    expect(light['--card-bg']).toBe('#ffffff');
    expect(light['--ink']).toBe('#1f1d1a');
    expect(light['--accent']).toBe('#8a5a00');
    expect(light['--honey']).toBe('#f2b62b');
    expect(COLUMN_DEFAULT).toEqual({ label: 'Default', bg: '#EFECE6', edge: '#E2DDD4', text: '#1F1D1A' });
    expect(PALETTE.tomato).toEqual({ label: 'Tomato', bg: '#FF8C78', edge: '#E8553F', text: '#400A03' });
    expect(PALETTE.ocean).toEqual({ label: 'Ocean', bg: '#6BB8F5', edge: '#2E86D9', text: '#042446' });
    expect(PALETTE.magenta).toEqual({ label: 'Magenta', bg: '#F58BD6', edge: '#D94BB0', text: '#430732' });

    // Option B core dark values match the owner-approved tokens.
    expect(dark['--canvas']).toBe('#161513');
    expect(dark['--toolbar-bg']).toBe('#201e1b');
    expect(dark['--card-bg']).toBe('#262420');
    expect(dark['--ink']).toBe('#f7f4ee');
    expect(DARK_INK.toLowerCase()).toBe(dark['--ink'].toLowerCase());
    expect(dark['--accent']).toBe('#ffca28');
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
    // --tick-edge: color-mix(in srgb, var(--accent) 75%, var(--card-bg)) >= 3:1 against card
    const tickEdge = mix(dark['--accent'], dark['--card-bg'], 0.75);
    expect(contrast(tickEdge, dark['--card-bg'])).toBeGreaterThanOrEqual(3);

    // Dark-only Option B rules: 1.5px container borders and 3px colored card top accent bar.
    expect(css).toMatch(/:root\[data-theme='dark'\]\s+\.column\s*\{\s*border-width:\s*1\.5px;\s*\}/);
    expect(css).toMatch(/:root\[data-theme='dark'\]\s+\.card\.tinted:not\(\.collapsed\)\s+\.card-header\s*\{[^}]*border-top:\s*3px solid var\(--tint-edge\);/);
  });
});
