import { useSyncExternalStore } from 'react';
import type { Board } from '../model/types';

/** Transient offer shown in the bottom-center pill after pasting multi-line plain text as 1 note. */
export interface SplitOffer {
  cardId: string;
  boardId: string;
  /** The text that was pasted into `cardId`; editing or deleting it invalidates the offer. */
  originalText: string;
  cardCount: number;
  colCount: number;
  lines: string[];
  n: number;
}

/** Whether `offer` is still valid on the current board (layout settles that only shift x/y keep it alive). */
export function isSplitOfferValid(offer: SplitOffer, board: Board, openBoard: string): boolean {
  if (openBoard !== offer.boardId) return false;
  if (Object.keys(board.cards).length !== offer.cardCount || Object.keys(board.columns).length !== offer.colCount) return false;
  const card = board.cards[offer.cardId];
  return card?.kind === 'note' && card.text === offer.originalText;
}

let current: SplitOffer | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

export const splitPaste = {
  get: () => current,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  offer(data: Omit<SplitOffer, 'n'>) {
    current = { ...data, n: ++seq };
    notify();
  },
  dismiss() {
    if (!current) return;
    current = null;
    notify();
  },
};

export function useSplitPaste(): SplitOffer | null {
  return useSyncExternalStore(splitPaste.subscribe, splitPaste.get, splitPaste.get);
}
