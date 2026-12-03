/**
 * Legacy localStorage key from the removed custom hotkeys feature (job 118, dropped in job 375).
 * Removed from storage on startup so nothing stale is left behind.
 */
export const HOTKEYS_KEY = 'note-board:hotkeys';

type KeyEventLike = { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean };

const ARROWS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

/**
 * The keys the board stops while the cursor has fallen out of a block's text box (job sync-keeps-cursor; owner
 * decision on PR #242, 2026-11-09): the ones that delete or move a block. Delete, Backspace, and the arrows
 * (Shift too). Every other key (Shift alone, Ctrl+C, Ctrl+D, Ctrl+arrows switching boards, Ctrl+Shift+Backspace,
 * which asks first) works as usual.
 */
export function stopsWhenLost(e: KeyEventLike): boolean {
  return !(e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'Delete' || e.key === 'Backspace' || ARROWS.has(e.key));
}
