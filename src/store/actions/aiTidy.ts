import * as B from '../../model/board';
import { canTidyNote } from '../../model/canTidyNote';
import { findJournalBoard, JOURNAL_NAME } from '../../model/journal';
import type { StoreContext } from '../core';

function isOpenJournalBoard(ctx: StoreContext): boolean {
  const open = ctx.state.boards.open;
  if (ctx.state.ui.journalBoard === open) return true;
  if (ctx.state.board.name !== JOURNAL_NAME) return false;
  const shared = ctx.state.ui.shares.flatMap((s) => s.boards);
  return findJournalBoard(ctx.workspace(), shared) === open;
}

/** Actions for "Tidy with AI" on board note cards (job 377). */
export function aiTidyActions(ctx: StoreContext) {
  /** Whether `cardId` on `boardId` (the open board) offers Tidy with AI: the one rule the card button and the actions use. */
  const allowed = (cardId: string, boardId = ctx.state.boards.open) => {
    const { board, boards, ui } = ctx.state;
    return (
      boards.open === boardId &&
      canTidyNote({
        card: board.cards[cardId],
        boardId,
        shares: ui.shares,
        sharesKnown: ui.sharesKnown,
        preview: ui.preview !== null,
        isJournalBoard: isOpenJournalBoard(ctx),
      })
    );
  };
  return {
    /** Whether the note `cardId` on the open board shows Tidy with AI. */
    canTidy: (cardId: string) => allowed(cardId),
    /** Opens the Tidy with AI dialog for `cardId` on the open board, if that note is eligible. */
    openTidyNote(cardId: string) {
      if (allowed(cardId)) ctx.updateUi({ tidyNote: { boardId: ctx.state.boards.open, cardId } });
    },

    /** Closes the Tidy with AI dialog without changing the board. */
    closeTidyNote() {
      if (ctx.state.ui.tidyNote !== null) ctx.updateUi({ tidyNote: null });
    },

    /**
     * Replaces the note's text with `tidiedText` as one ordinary undoable change (not merged with earlier typing).
     * Refuses without changing anything if the board switched, the note disappeared, its text changed since
     * tidying started, or the note can no longer be tidied.
     */
    applyTidiedNote(
      boardId: string,
      cardId: string,
      expectedText: string,
      tidiedText: string,
    ): 'applied' | 'changed' {
      if (!allowed(cardId, boardId)) return 'changed';
      let applied = false;
      ctx.commit(
        (b) => {
          const card = b.cards[cardId];
          if (!card || card.kind !== 'note' || card.text !== expectedText) return null;
          applied = true;
          return B.updateCard(b, cardId, (c) =>
            c.kind === 'note' ? (({ rich: _r, ...rest }) => ({ ...rest, text: tidiedText }))(c) : c,
          );
        },
        { ui: { tidyNote: null } },
      );
      return applied ? 'applied' : 'changed';
    },
  };
}
