/** The 8 bold column colours: the Colour menu's third row (owner request, 2026-10-15). */
export const BOLD_KEYS = ['tomato', 'tangerine', 'sunflower', 'grass', 'emerald', 'ocean', 'violet', 'magenta'] as const;

export type BoldKey = (typeof BOLD_KEYS)[number];

/** Whether a colour is one of the bold ones (their soft greys would be too faint on it). */
const BOLD = new Set<string>(BOLD_KEYS);
export function isBold(key: string | null | undefined): boolean {
  return key != null && BOLD.has(key);
}

/**
 * The 24 column colours, in the order the Colour menu shows them: 16 pastels (by hue, greys
 * last), then the 8 bold ones.
 */
export const COLOR_KEYS = [
  'butter',
  'sand',
  'peach',
  'coral',
  'rose',
  'orchid',
  'lavender',
  'periwinkle',
  'sky',
  'aqua',
  'teal',
  'mint',
  'sage',
  'lime',
  'slate',
  'stone',
  ...BOLD_KEYS,
] as const;
export type ColorKey = (typeof COLOR_KEYS)[number];

export interface Swatch {
  label: string;
  bg: string;
  edge: string;
  text: string;
}

export const PALETTE: Record<ColorKey, Swatch> = {
  butter: { label: 'Butter', bg: '#FADD8D', edge: '#D6B556', text: '#6B4600' },
  sand: { label: 'Sand', bg: '#EDD7B3', edge: '#C8B087', text: '#5E4724' },
  peach: { label: 'Peach', bg: '#FFCFA7', edge: '#DCA77A', text: '#7A3A0E' },
  coral: { label: 'Coral', bg: '#FFC4B0', edge: '#DC9B85', text: '#8A2F17' },
  rose: { label: 'Rose', bg: '#FFC4D3', edge: '#DC9BAC', text: '#8A1F3D' },
  orchid: { label: 'Orchid', bg: '#F4C5F1', edge: '#D09CCD', text: '#7A2A73' },
  lavender: { label: 'Lavender', bg: '#DBCCFF', edge: '#B5A4DD', text: '#4B2E8A' },
  periwinkle: { label: 'Periwinkle', bg: '#C7CFFF', edge: '#A0A8DD', text: '#2F3C8A' },
  sky: { label: 'Sky', bg: '#C2D9FF', edge: '#99B2DD', text: '#1F4A8A' },
  aqua: { label: 'Aqua', bg: '#AAE5F4', edge: '#7BBFD0', text: '#135A6B' },
  teal: { label: 'Teal', bg: '#B0E6E2', edge: '#83C1BC', text: '#155E58' },
  mint: { label: 'Mint', bg: '#BBE8CD', edge: '#90C3A5', text: '#1B5A3C' },
  sage: { label: 'Sage', bg: '#CEDFC2', edge: '#A6B999', text: '#3D5233' },
  lime: { label: 'Lime', bg: '#D6EB96', edge: '#AFC562', text: '#4A5C12' },
  slate: { label: 'Slate', bg: '#CDD8E4', edge: '#A6B2BF', text: '#36424F' },
  stone: { label: 'Stone', bg: '#E9E2D6', edge: '#C3BBAE', text: '#3F3B35' },
  tomato: { label: 'Tomato', bg: '#FF8C78', edge: '#E8553F', text: '#400A03' },
  tangerine: { label: 'Tangerine', bg: '#FFAA5C', edge: '#EE7F1A', text: '#4A2000' },
  sunflower: { label: 'Sunflower', bg: '#FFD84A', edge: '#E8B400', text: '#4D3800' },
  grass: { label: 'Grass', bg: '#A6DB5E', edge: '#6FB02A', text: '#253F00' },
  emerald: { label: 'Emerald', bg: '#5FD6A4', edge: '#1FA673', text: '#00301D' },
  ocean: { label: 'Ocean', bg: '#6BB8F5', edge: '#2E86D9', text: '#042446' },
  violet: { label: 'Violet', bg: '#B9A0FF', edge: '#8A63F0', text: '#220E52' },
  magenta: { label: 'Magenta', bg: '#F58BD6', edge: '#D94BB0', text: '#430732' },
};

/**
 * The order Auto-colour hands out colours in: the bold ones first, then the pastels. Neighbouring
 * entries are far apart in hue, so columns next to each other look clearly different.
 */
export const AUTO_COLOUR_ORDER: readonly ColorKey[] = [
  'ocean',
  'tomato',
  'emerald',
  'violet',
  'sunflower',
  'magenta',
  'grass',
  'tangerine',
  'sky',
  'peach',
  'mint',
  'lavender',
  'butter',
  'teal',
  'rose',
  'lime',
  'periwinkle',
  'coral',
  'aqua',
  'orchid',
  'sage',
  'sand',
  'slate',
  'stone',
];

/** A column that has never been recoloured: a deeper shade of the board, set by each colour theme (tokens.css). */
export const COLUMN_DEFAULT: Swatch = { label: 'Default', bg: 'var(--column-bg)', edge: 'transparent', text: 'var(--ink)' };

export function isColorKey(x: unknown): x is ColorKey {
  return typeof x === 'string' && (COLOR_KEYS as readonly string[]).includes(x);
}
