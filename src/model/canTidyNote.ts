import { viewOnly } from './sharing';
import type { Card } from './types';

// Kept in a tiny module so the eager store never pulls aiTidy.ts / aiCategories.ts into the sign-in bundle.

export interface ShareOf {
  root: string;
  boards: string[];
  owner: boolean;
}

/**
 * Which boards are this person's own for AI features: every board but those of a share someone else shared
 * with them (its starting board and every board in it; the same test as restorable in sharing.ts). A board
 * they shared with others stays their own. While the shares are not known yet (`known` false) no board
 * counts as own, so nothing is sent and no label is used until they are.
 */
export function ownBoards(shares: ShareOf[], known: boolean): (boardId: string) => boolean {
  if (!known) return () => false;
  const theirs = new Set(shares.filter((s) => !s.owner).flatMap((s) => [s.root, ...s.boards]));
  return (boardId) => !theirs.has(boardId);
}

/**
 * Whether a card on `boardId` offers "Tidy with AI": only editable board note cards on the person's own boards.
 * Never checklists, links, board cards, completed records, Journal notes, old-version previews, view/comment-only
 * boards, or boards shared with this person by someone else. Boards this person shared themselves count as own.
 */
export function canTidyNote({
  card,
  boardId,
  shares,
  sharesKnown,
  preview,
  isJournalBoard = false,
}: {
  card: Card | undefined;
  boardId: string;
  shares: (ShareOf & { role?: string })[];
  sharesKnown: boolean;
  preview: boolean;
  isJournalBoard?: boolean;
}): boolean {
  if (!card || card.kind !== 'note') return false;
  if (isJournalBoard || card.rich !== undefined || card.general !== undefined) return false;
  if (preview) return false;
  if (viewOnly(shares, boardId)) return false;
  if (!ownBoards(shares, sharesKnown)(boardId)) return false;
  return true;
}
