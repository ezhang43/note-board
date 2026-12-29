import { COLUMN_DEFAULT, PALETTE, type ColorKey, type Swatch } from './palette';

/** Light or dark look. A per-device view setting: not board data, not undoable, not synced. */
export type Theme = 'light' | 'dark';

/** Where this device remembers a light / dark choice once the toggle has been pressed. */
export const THEME_KEY = 'note-board:theme';

/**
 * Color themes (job 112): each changes the toolbar's colour, the accent and the board's tint, in both light and dark; cards
 * stay as they are. A per-device view setting like Theme. The colours themselves live in styles.css
 * (`:root[data-color-theme='ocean']` and its dark twin); Honey is the plain look, with no rules of its own.
 * `dot` is the theme's honey colour, shown in the Appearance menu (a test keeps it equal to the CSS).
 */
export const COLOR_THEMES = [
  { key: 'honey', label: 'Honey', dot: '#ffcf3f' },
  { key: 'ocean', label: 'Ocean', dot: '#62b6e8' },
  { key: 'forest', label: 'Forest', dot: '#8ccb7b' },
  { key: 'lavender', label: 'Lavender', dot: '#b99cea' },
  { key: 'rose', label: 'Rose', dot: '#f09ab3' },
  { key: 'slate', label: 'Slate', dot: '#a3b6c9' },
] as const;

export type ColorTheme = (typeof COLOR_THEMES)[number]['key'];

/** Where this device remembers the color theme. */
export const COLOR_THEME_KEY = 'note-board:color-theme';

/** The color theme saved on this device, or Honey. */
export function startingColorTheme(saved: string | null): ColorTheme {
  return COLOR_THEMES.find((t) => t.key === saved)?.key ?? 'honey';
}

/** Text colour on dark backgrounds (dark mode's --ink). */
export const DARK_INK = '#FBF6E6';

/** The choice saved on this device; with none saved, follow the computer's setting. */
export function startingTheme(saved: string | null, prefersDark: boolean): Theme {
  if (saved === 'light' || saved === 'dark') return saved;
  return prefersDark ? 'dark' : 'light';
}

/** Dark mode's column & card-top colours (owner pick 2026-12-04, stronger with Honey Block, 2026-12-26): vibrant jewel shades, WCAG AA readable. */
export const DARK_PALETTE: Record<ColorKey, Swatch> = {
  butter: { label: 'Butter', bg: '#715A00', edge: '#D9B026', text: '#FFF0A3' },
  sand: { label: 'Sand', bg: '#69502C', edge: '#BA9154', text: '#FAE5C3' },
  peach: { label: 'Peach', bg: '#834413', edge: '#E07B34', text: '#FFDBBD' },
  coral: { label: 'Coral', bg: '#8A3120', edge: '#E35D42', text: '#FFCDC2' },
  rose: { label: 'Rose', bg: '#882342', edge: '#E04C78', text: '#FFC9D9' },
  orchid: { label: 'Orchid', bg: '#792682', edge: '#CC52DB', text: '#FAD1FF' },
  lavender: { label: 'Lavender', bg: '#51359A', edge: '#916DF2', text: '#E6D6FF' },
  periwinkle: { label: 'Periwinkle', bg: '#37449D', edge: '#6F85F2', text: '#D6DFFF' },
  sky: { label: 'Sky', bg: '#1C5599', edge: '#4A98F5', text: '#CCE5FF' },
  aqua: { label: 'Aqua', bg: '#04617B', edge: '#32B2D9', text: '#BAF2FF' },
  teal: { label: 'Teal', bg: '#02665D', edge: '#2EBAA9', text: '#B5F7EE' },
  mint: { label: 'Mint', bg: '#0D663B', edge: '#38BA75', text: '#BFF7D8' },
  sage: { label: 'Sage', bg: '#365E2D', edge: '#6EB060', text: '#D5F5CE' },
  lime: { label: 'Lime', bg: '#4C6606', edge: '#98C229', text: '#E6FAAA' },
  slate: { label: 'Slate', bg: '#384D65', edge: '#6C8EB3', text: '#D9E8F7' },
  stone: { label: 'Stone', bg: '#504A41', edge: '#877D6E', text: '#F0EAE1' },
  tomato: { label: 'Tomato', bg: '#A61C0F', edge: '#FF5947', text: '#FFE0DC' },
  tangerine: { label: 'Tangerine', bg: '#974200', edge: '#FF8C2E', text: '#FFECD6' },
  sunflower: { label: 'Sunflower', bg: '#7C5B00', edge: '#F5C418', text: '#FFF7BD' },
  grass: { label: 'Grass', bg: '#376C02', edge: '#84D62D', text: '#E6FFBD' },
  emerald: { label: 'Emerald', bg: '#006E44', edge: '#28DB91', text: '#CCFFEB' },
  ocean: { label: 'Ocean', bg: '#0458A4', edge: '#42A4FF', text: '#DEEEFF' },
  violet: { label: 'Violet', bg: '#5626BE', edge: '#A06EFF', text: '#EDE3FF' },
  magenta: { label: 'Magenta', bg: '#980F7B', edge: '#F54CD0', text: '#FFDEF7' },
};

/** An uncoloured column in dark mode. */
export const DARK_COLUMN_DEFAULT: Swatch = { label: 'Default', bg: 'var(--column-bg)', edge: 'transparent', text: DARK_INK };

/** The swatch to draw a colour with in this theme (null = an uncoloured column). */
export function swatchFor(key: ColorKey | null, theme: Theme): Swatch {
  if (theme === 'dark') return key ? DARK_PALETTE[key] : DARK_COLUMN_DEFAULT;
  return key ? PALETTE[key] : COLUMN_DEFAULT;
}
