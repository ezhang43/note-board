import { doneCount } from './checklist';
import { COLOR_KEYS, type ColorKey } from './palette';
import { findMatches } from './search';
import type { Board, Card } from './types';

// Dim the cards that don't match (owner request 2027-01-02). Only how the board looks: nothing moves,
// nothing is saved, and it ends when Search closes.

/** What stays bright: cards that match every filter that is on. */
export interface DimFilter {
  /** Cards Search finds the typed words in. */
  words: boolean;
  /** Checklists with something left to do. */
  open: boolean;
  /** Cards and containers in one of these colors; none picked: any. */
  colors: readonly ColorKey[];
}

export const NO_DIM: DimFilter = { words: false, open: false, colors: [] };

/** Whether any filter is on. "Matches" with nothing typed doesn't count. */
export const isDimming = (f: DimFilter, query: string) => f.open || f.colors.length > 0 || (f.words && query.trim() !== '');

/** Something left to do, as the list's own "3 of 5 done" counts it (blank and Won’t do items don't count). */
const hasOpen = (card: Card) => {
  if (card.kind !== 'todo') return false;
  const { done, total } = doneCount(card.items);
  return done < total;
};

/**
 * The cards and containers to dim, and how many of the board's cards stay bright. A container stays
 * bright with any card in it, or when it matches by itself (its color or title; then every card in it
 * counts as matching too). The cards in a dimmed container aren't listed: they fade with it.
 */
export function dimmed(board: Board, filter: DimFilter, query: string): { ids: ReadonlySet<string>; kept: number; total: number } {
  const ids = new Set<string>();
  const on = isDimming(filter, query);
  const found = on && filter.words && query.trim() ? new Set(findMatches(board, query).map((m) => m.key.split(':')[1])) : null;
  const colors = filter.colors.length ? new Set<ColorKey | null | undefined>(filter.colors) : null;
  let kept = 0;
  let total = 0;
  const matches = (card: Card, col?: { id: string; color: ColorKey | null }) =>
    (!found || found.has(card.id) || (!!col && found.has(col.id))) &&
    (!colors || colors.has(card.titleColor) || (!!col && colors.has(col.color))) &&
    (!filter.open || hasOpen(card));
  for (const id of board.order) {
    const col = board.columns[id];
    const cards = (col ? col.cardIds : [id]).flatMap((c) => (board.cards[c] && board.cards[c].kind !== 'completed' ? [board.cards[c]] : []));
    const faded = on ? cards.filter((c) => !matches(c, col)) : [];
    total += cards.length;
    kept += cards.length - faded.length;
    if (!on) continue;
    const itself = !!col && !filter.open && (!found || found.has(id)) && (!colors || colors.has(col.color));
    if (col && !itself && faded.length === cards.length) ids.add(id);
    else for (const c of faded) ids.add(c.id);
  }
  return { ids, kept, total };
}

/** The colors in use on the board, in the Color menu's order, and the `picked` ones even where nothing has them (another board may be open now). */
export function boardColors(board: Board, picked: readonly ColorKey[]): ColorKey[] {
  const used = new Set<ColorKey | null | undefined>(picked);
  for (const c of Object.values(board.columns)) used.add(c.color);
  for (const c of Object.values(board.cards)) if (c.kind !== 'completed') used.add(c.titleColor);
  return COLOR_KEYS.filter((k) => used.has(k));
}
